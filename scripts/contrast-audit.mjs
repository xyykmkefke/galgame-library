// 文字可见度审计：PC-98 暗色单主题 × 20 种 UI 状态。
// 无头浏览器渲染真实页面，遍历每个状态下所有可见文字，取计算后的前景色与实际生效
// 背景色（含透明度合成、渐变近似、图片底纹的最坏情况），按 WCAG AA（正文 4.5 / 大字 3.0）判定。
// 用法：node scripts/contrast-audit.mjs [--check]
//   --check：不达标或任一状态审计失败时以 1 退出，可作为 CI 门禁
//
// 与 bangumi-anime-library 的同名脚本同源：注入页面的审计函数（AUDIT_FN）逐字沿用，
// 差异只在页面骨架（PC-98 十个主菜单页 + ADV 对话框）与状态清单。
// 每个 setup 都显式校验入口存在，缺元素直接抛错——静默 no-op 会让审计退化成「背景页假通过」。

import http from 'node:http';
import net from 'node:net';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { profileDir } from './profile-dir.mjs';
import { acquireBrowserLock, releaseBrowserLock } from './browser-lock.mjs';
import { sleep } from './util.mjs';

// 这个工具只认 --check：拼错的开关不能被当成「没传」
const ARGS = process.argv.slice(2);
const UNKNOWN = ARGS.filter((a) => a !== '--check');
if (UNKNOWN.length) {
  console.error('未知开关：' + UNKNOWN.join(' ') + '（只接受 --check）');
  process.exit(1);
}
const CHECK = ARGS.includes('--check');
const ROOT = path.resolve(import.meta.dirname, '..');
// 与 verify.mjs（8792 / 9338）错开，避免两条自动化同时跑时互抢端口
const BASE_PORT = 8794;
const BASE_CDP_PORT = 9340;
let PORT = BASE_PORT;
let CDP_PORT = BASE_CDP_PORT;
const TIMEOUT_MS = 30000;

const EDGE_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
].filter(Boolean);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

function findBrowser() {
  const found = EDGE_CANDIDATES.find((p) => existsSync(p));
  if (!found) throw new Error('未找到 Edge/Chrome，可执行文件不存在');
  return found;
}

function startServer() {
  return http.createServer(async (req, res) => {
    try {
      let pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (pathname === '/') pathname = '/index.html';
      const file = path.join(ROOT, pathname);
      const rel = path.relative(ROOT, file);
      if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('forbidden');
      const data = await readFile(file);
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    }
  });
}

// 找一个能监听的端口：默认用 BASE_PORT，被占用就向后顺延几个。
async function listenWithFallback(server) {
  for (let i = 0; i < 12; i += 1) {
    const port = BASE_PORT + i;
    const ok = await new Promise((resolve) => {
      const onErr = (e) => { server.removeListener('listening', onOk); resolve(e.code !== 'EADDRINUSE'); };
      const onOk = () => { server.removeListener('error', onErr); resolve(true); };
      server.once('error', onErr);
      server.once('listening', onOk);
      server.listen(port, '127.0.0.1');
    });
    if (ok && server.listening) { PORT = port; return port; }
    await sleep(200);
  }
  throw new Error(`端口 ${BASE_PORT}~${BASE_PORT + 11} 都被占用，无法启动静态服务`);
}

async function pickFreePort(base) {
  for (let i = 0; i < 12; i += 1) {
    const port = base + i;
    const free = await new Promise((resolve) => {
      const probe = net.createServer();
      probe.once('error', () => resolve(false));
      probe.once('listening', () => probe.close(() => resolve(true)));
      probe.listen(port, '127.0.0.1');
    });
    if (free) return port;
  }
  throw new Error(`CDP 端口 ${base}~${base + 11} 都被占用`);
}

// 与 verify.mjs 同一套取页方式：固定调试端口 + HTTP 轮询 /json。
// 进程退出不立即判失败：Edge 158 起 launcher 会立刻 exit 0，把真正的浏览器交给
// --user-data-dir 指向的实例继续跑（实测 CDP 在 1s 内可用）。
async function getDebugPage(proc) {
  const deadline = Date.now() + 60000;
  let exitedAt = 0;
  while (Date.now() < deadline) {
    if (proc && proc.exitCode !== null && !exitedAt) exitedAt = Date.now();
    if (exitedAt && Date.now() - exitedAt > 15000) {
      throw new Error(`浏览器启动后退出（exit ${proc.exitCode}），15s 内未能连接调试端口 ${CDP_PORT}`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json`);
      const pages = await res.json();
      const page = pages.find((t) => t.type === 'page' && String(t.url).includes(`:${PORT}`));
      if (page && page.webSocketDebuggerUrl) return page;
    } catch {}
    await sleep(250);
  }
  throw new Error(`无法连接到浏览器调试端口（${CDP_PORT}，等待 60s 超时）`);
}

function createCdp(ws) {
  let seq = 0;
  const pending = new Map();
  function rejectAll(reason) {
    for (const [, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    pending.clear();
  }
  ws.onclose = () => rejectAll('CDP 连接已关闭');
  ws.onerror = () => rejectAll('CDP 连接出错');
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      clearTimeout(entry.timer);
      pending.delete(msg.id);
      entry.resolve(msg);
      return;
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP ${method} 超时（${TIMEOUT_MS}ms）`));
      }, TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer });
      try {
        ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        reject(err);
      }
    });
  const evaluate = async (expression) => {
    const res = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.result?.exceptionDetails) {
      throw new Error('页面脚本异常：' + JSON.stringify(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text));
    }
    return res.result?.result?.value;
  };
  return { send, evaluate };
}

// 与 verify.mjs 的同名函数同源：只用 pid 版 taskkill 会漏杀 launcher 模式下的浏览器。
function killBrowserTree(child, profile) {
  if (process.platform !== 'win32') {
    try { child?.kill('SIGTERM'); } catch {}
    return;
  }
  if (child && child.pid) {
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  }
  const tag = path.basename(profile);
  const ps = [
    'Get-CimInstance Win32_Process -Filter "Name=\'msedge.exe\'"',
    `| Where-Object { $_.CommandLine -like '*${tag}*' }`,
    '| ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch {} }',
  ].join(' ');
  try {
    spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  } catch {}
}

// ---- 注入页面的审计逻辑（字符串形式，与 bangumi-anime-library 逐字同源）----
const AUDIT_FN = `(() => {
  function parseColor(c) {
    if (!c || c === 'transparent') return null;
    const m = c.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const p = m[1].split(',').map((s) => parseFloat(s.trim()));
    if (p.length >= 3) return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    return null;
  }
  function lum(rgb) {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function ratio(l1, l2) {
    const a = Math.max(l1, l2), b = Math.min(l1, l2);
    return (a + 0.05) / (b + 0.05);
  }
  function over(top, bottom) {
    const a = top[3];
    if (a >= 1) return [top[0], top[1], top[2], 1];
    return [
      top[0] * a + bottom[0] * (1 - a),
      top[1] * a + bottom[1] * (1 - a),
      top[2] * a + bottom[2] * (1 - a),
      a + bottom[3] * (1 - a),
    ];
  }
  function gradientAvg(bgImage) {
    const colors = (bgImage.match(/rgba?\\([^)]*\\)/g)) || [];
    if (!colors.length) return null;
    let r = 0, g = 0, b = 0, a = 0;
    for (const c of colors) {
      const p = parseColor(c);
      if (p) { r += p[0]; g += p[1]; b += p[2]; a += p[3]; }
    }
    const n = colors.length;
    return [r / n, g / n, b / n, a / n];
  }
  function desc(el) {
    const parts = [];
    let node = el;
    for (let i = 0; node && i < 4; i += 1, node = node.parentElement) {
      let s = node.tagName.toLowerCase();
      if (node.id && i === 0) s += '#' + node.id;
      const cls = (node.getAttribute && node.getAttribute('class') || '').split(/\\s+/).filter(Boolean).slice(0, 2).join('.');
      if (cls) s += '.' + cls;
      parts.push(s);
    }
    return parts.join(' < ');
  }
  function isVisible(el) {
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || st.visibility === 'collapse') return false;
    if (parseFloat(st.opacity || '1') === 0) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    return true;
  }
  function auditOne(el, style) {
    const fg0 = parseColor(style.color);
    if (!fg0) return null;
    const op = parseFloat(style.opacity || '1');
    // 向上收集生效背景层（含渐变近似），同时探测图片底纹：
    // CSS 背景图 + 祖先子树中与元素矩形相交的 <img>（如封面芯片徽章）
    const layers = [];
    let imageBg = false;
    const elRect = el.getBoundingClientRect();
    let node = el;
    while (node && node.nodeType === 1) {
      const st = getComputedStyle(node);
      const lop = parseFloat(st.opacity || '1');
      const bgc = parseColor(st.backgroundColor);
      const bi = st.backgroundImage || 'none';
      if (/url\\(/.test(bi)) imageBg = true;
      if (!imageBg && node.tagName !== 'IMG' && node.querySelector && node.querySelector('img')) {
        for (const im of node.querySelectorAll('img')) {
          const r = im.getBoundingClientRect();
          const overlap = !(r.right < elRect.left || r.left > elRect.right ||
            r.bottom < elRect.top || r.top > elRect.bottom);
          if (overlap && r.width > 0 && r.height > 0) { imageBg = true; break; }
        }
      }
      if (bi !== 'none' && !/url\\(/.test(bi)) {
        const gi = gradientAvg(bi);
        if (gi) layers.push({ c: gi[3] >= 1 ? [gi[0], gi[1], gi[2], 1] : over(gi, bgc || [0, 0, 0, 1]), op: lop });
      } else if (bgc && bgc[3] > 0) {
        layers.push({ c: bgc, op: lop });
      }
      node = node.parentElement;
    }
    function compositeBg(base) {
      let acc = base;
      for (let i = layers.length - 1; i >= 0; i -= 1) {
        const L = layers[i];
        const c = [L.c[0], L.c[1], L.c[2], L.c[3] * L.op];
        acc = over(c, acc);
      }
      return acc;
    }
    const bgBlack = compositeBg([0, 0, 0, 1]);
    const bgWhite = compositeBg([255, 255, 255, 1]);
    // 有没有真正不透明的祖先底色：compositeBg 的种子 alpha=1，所以最终 alpha 恒为 1，
    // 用 bgBlack[3]>=0.99 判断永远成立——原先那个「白底近似」分支因此不可达。
    // 改为看收集到的层里是否存在不透明层；一层都没有（透明到根）时黑白两种底都算，取最差。
    const hasOpaqueLayer = layers.some((L) => L.c[3] * L.op >= 0.99);
    const bgs = imageBg || !hasOpaqueLayer ? [bgBlack, bgWhite] : [bgBlack];
    const size = parseFloat(style.fontSize);
    const weight = parseInt(style.fontWeight, 10) || 400;
    const isLarge = size >= 24 || (size >= 18.66 && weight >= 700);
    const thr = isLarge ? 3 : 4.5;
    let worst = null;
    for (const bg of bgs) {
      const effFg = over([fg0[0], fg0[1], fg0[2], fg0[3] * op], bg);
      const r = ratio(lum(effFg), lum(bg));
      if (!worst || r < worst.r) worst = { r, bg, effFg };
    }
    let text = '';
    for (const n of el.childNodes) {
      if (n.nodeType === 3 && n.textContent.trim()) { text = n.textContent.trim(); break; }
    }
    if (!text && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
      text = el.value || el.placeholder || '';
    }
    if (!text) return null;
    return {
      d: desc(el),
      t: text.slice(0, 16),
      fg: 'rgb(' + Math.round(worst.effFg[0]) + ',' + Math.round(worst.effFg[1]) + ',' + Math.round(worst.effFg[2]) + ')',
      bg: 'rgb(' + Math.round(worst.bg[0]) + ',' + Math.round(worst.bg[1]) + ',' + Math.round(worst.bg[2]) + ')',
      r: Math.round(worst.r * 100) / 100,
      thr,
      large: isLarge,
      img: imageBg,
    };
  }
  const out = [];
  const seen = new Set();
  let total = 0;
  const all = document.body.querySelectorAll('*');
  for (const el of all) {
    if (!isVisible(el)) continue;
    const style = getComputedStyle(el);
    // 文字本身不可见（color 的 alpha 为 0）时不算「可读文本」：
    // 例如未选中的勾选框里藏起来的 ✓、用文字占位的纯图形标记。
    const ownColor = parseColor(style.color);
    if (ownColor && ownColor[3] === 0) continue;
    // WCAG 1.4.3 豁免「未激活的界面组件」：禁用态控件不参与对比度审计。
    if (el.matches && el.matches(':disabled')) continue;
    if (el.closest && el.closest('fieldset[disabled]')) continue;
    let hasOwnText = false;
    for (const n of el.childNodes) {
      if (n.nodeType === 3 && n.textContent.trim()) { hasOwnText = true; break; }
    }
    const isInput = (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && (el.value || el.placeholder);
    if (!hasOwnText && !isInput) continue;
    // 有子元素承载文字的容器跳过，避免容器继承色重复上报
    if (hasOwnText && el.querySelector && el.children.length && style.color) {
      const onlyStructural = [...el.children].every((c) => {
        const cs = getComputedStyle(c);
        return cs.position === 'absolute' || cs.position === 'fixed';
      });
      if (!onlyStructural) continue;
    }
    const res = auditOne(el, style);
    if (!res) continue;
    total += 1;
    const key = res.d + '|' + res.fg + '|' + res.bg + '|' + res.thr + '|' + res.img;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(res);
    }
  }
  return { total, unique: out.length, items: out };
})()`;

// ---- 状态清单：按「PC-98 视觉小说界面」改版后的信息架构 ----
// 十个主菜单页（#advMenu [data-page]）、作品一览 #grid .card、存档槽 #slotGrid、
// 全部记录 #mineGrid、七个全屏统计页（历史 id 仍叫 *Modal）、ADV 对话框 #modal、
// 快捷状态菜单 #cardMenu、SYSTEM 消息行 #toast。
// 每个 setup 都显式校验入口存在，缺元素直接抛错——静默 no-op 会让审计退化成「背景页假通过」。
const pageState = (page, label, panelId) => ({
  name: label,
  setup: `(function(){
    var b = document.querySelector('#advMenu [data-page="${page}"]');
    if (!b) throw new Error('${page} 入口缺失');
    b.click();
    var p = document.getElementById('${panelId}');
    if (!p || p.hidden) throw new Error('${panelId} 未显示');
    if (!p.textContent.trim()) throw new Error('${panelId} 无内容');
  })()`,
});

const STATES = [
  {
    name: '作品一览',
    setup: `(function(){
      var b = document.querySelector('#advMenu [data-page="works"]');
      if (!b) throw new Error('works 入口缺失');
      b.click();
      if (document.getElementById('page-works').hidden) throw new Error('作品一览未显示');
      if (!document.querySelector('#grid .card')) throw new Error('卡片未渲染');
    })()`,
  },
  {
    name: '作品一览 + 筛选面板',
    setup: `(function(){
      var w = document.querySelector('#advMenu [data-page="works"]');
      if (!w) throw new Error('works 入口缺失');
      w.click();
      var b = document.getElementById('filterToggle');
      if (!b) throw new Error('filterToggle 缺失');
      b.click();
      var s = document.getElementById('filterSheet');
      if (!s || s.hidden) throw new Error('筛选面板未打开');
    })()`,
    cleanup: `(function(){
      var b = document.getElementById('filterToggle');
      if (b && b.getAttribute('aria-expanded') === 'true') b.click();
    })()`,
  },
  {
    name: '游玩记录（存档槽）',
    setup: `(function(){
      var b = document.querySelector('#advMenu [data-page="records"]');
      if (!b) throw new Error('records 入口缺失');
      b.click();
      if (document.getElementById('page-records').hidden) throw new Error('游玩记录页未显示');
      if (!document.querySelector('#slotGrid .card')) throw new Error('存档槽未渲染');
    })()`,
  },
  {
    name: '游玩记录 + 全部记录',
    setup: `(function(){
      var b = document.querySelector('#advMenu [data-page="records"]');
      if (!b) throw new Error('records 入口缺失');
      b.click();
      var all = document.getElementById('allRecordsBtn');
      if (!all) throw new Error('allRecordsBtn 缺失');
      all.click();
      var g = document.getElementById('mineGrid');
      if (!g || g.hidden) throw new Error('全部记录列表未展开');
      if (!g.querySelector('.card')) throw new Error('全部记录为空');
    })()`,
  },
  {
    name: '游玩记录 + 批量选择',
    setup: `(function(){
      var b = document.querySelector('#advMenu [data-page="records"]');
      if (!b) throw new Error('records 入口缺失');
      b.click();
      var bb = document.getElementById('bulkBtn');
      if (!bb) throw new Error('bulkBtn 缺失');
      bb.click();
      // 底部操作栏只在「已选中至少一条」时出现（renderBulkBar：!on || count === 0 就藏），
      // 所以必须先选一条再断言。选中态（.selbox / .card.selected）只有 cardHtml 会渲染，
      // 存档槽那条路径只改计数、不改卡片外观（见 README 的已知缺口），所以在「全部记录」里选。
      var all = document.getElementById('allRecordsBtn');
      if (!all) throw new Error('allRecordsBtn 缺失');
      all.click();
      var s = document.querySelector('#mineGrid .card [data-act="select"]');
      if (!s) throw new Error('批量勾选框缺失');
      s.click();
      if (!document.querySelector('#mineGrid .card.selected')) throw new Error('选中态未渲染');
      var bar = document.getElementById('bulkBar');
      if (!bar || bar.hidden) throw new Error('批量栏未出现');
    })()`,
    cleanup: `(function(){
      var bb = document.getElementById('bulkBtn');
      if (bb) bb.click();
    })()`,
  },
  pageState('series', '系列', 'seriesModal'),
  pageState('staffs', '制作人员', 'staffModal'),
  pageState('devs', '开发商', 'devModal'),
  pageState('genres', '题材', 'genreModal'),
  pageState('platforms', '平台', 'platformModal'),
  pageState('timeline', '足迹', 'timelineModal'),
  pageState('stats', '数据统计', 'statsModal'),
  pageState('system', '系统', 'page-system'),
  {
    name: '详情对话框（未收藏条目）',
    setup: `(function(){
      var w = document.querySelector('#advMenu [data-page="works"]');
      if (!w) throw new Error('works 入口缺失');
      w.click();
      // 从后往前找一张「未收藏」卡片（按钮文案含「加入」）：不依赖固定索引 100（分页/筛选后数量会变）
      var cards = document.querySelectorAll('#grid .card');
      if (!cards.length) throw new Error('网格无卡片');
      var opened = false;
      for (var i = cards.length - 1; i >= 0 && i > cards.length - 40; i--) {
        cards[i].click();
        var t = document.getElementById('detailToggle');
        if (t && t.textContent.indexOf('加入') !== -1) { opened = true; break; }
        var mc = document.getElementById('modalClose'); if (mc) mc.click();
      }
      if (!opened) throw new Error('未找到未收藏条目卡片');
      var m = document.getElementById('modal');
      if (!m || m.hidden) throw new Error('详情未打开');
    })()`,
    cleanup: `(function(){
      var m = document.getElementById('modal');
      if (m && !m.hidden) { var c = document.getElementById('modalClose'); if (c) c.click(); }
    })()`,
  },
  {
    name: '详情 + 状态选项（已收藏条目）',
    setup: `(function(){
      var b = document.querySelector('#advMenu [data-page="records"]');
      if (!b) throw new Error('records 入口缺失');
      b.click();
      var c = document.querySelector('#slotGrid .card');
      if (!c) throw new Error('存档槽卡片缺失');
      c.click();
      var m = document.getElementById('modal');
      if (!m || m.hidden) throw new Error('详情未打开');
      // 改版后状态选项是默认收起的 split-menu，需点 caret（或主按钮）展开
      var o = document.getElementById('statusOpts');
      if (o && o.hidden) { var caret = document.getElementById('detailCaret'); if (caret) caret.click(); }
      if (!o || o.hidden) throw new Error('状态选项未展开');
    })()`,
    cleanup: `(function(){
      var m = document.getElementById('modal');
      if (m && !m.hidden) { var c = document.getElementById('modalClose'); if (c) c.click(); }
    })()`,
  },
  {
    name: '快捷状态菜单',
    setup: `(function(){
      var w = document.querySelector('#advMenu [data-page="works"]');
      if (w) w.click();
      var m = document.querySelector('#grid .card [data-act="menu"]');
      if (!m) throw new Error('卡片菜单按钮缺失');
      m.click();
      var cm = document.getElementById('cardMenu');
      if (!cm || cm.hidden) throw new Error('快捷状态菜单未打开');
    })()`,
    cleanup: `(function(){
      var cm = document.getElementById('cardMenu');
      if (cm && !cm.hidden) {
        document.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        // 兜底：应用只在「点击外部」时关闭，合成事件没关掉就直接收起，避免污染下一个状态
        if (!cm.hidden) cm.hidden = true;
      }
    })()`,
  },
  {
    name: '帮助浮层',
    setup: `(function(){
      var b = document.getElementById('helpBtn');
      if (!b) throw new Error('helpBtn 缺失');
      b.click();
      var h = document.getElementById('help');
      if (!h || h.hidden) throw new Error('帮助浮层未打开');
    })()`,
    cleanup: `(function(){
      var h = document.getElementById('help');
      if (h && !h.hidden) { var c = document.getElementById('helpClose'); if (c) c.click(); }
    })()`,
  },
  {
    name: '设置浮层',
    setup: `(function(){
      var b = document.querySelector('#advMenu [data-page="system"]');
      if (!b) throw new Error('system 入口缺失');
      b.click();
      var s = document.querySelector('#page-system [data-more="settings"]');
      if (!s) throw new Error('设置入口缺失');
      s.click();
      var m = document.getElementById('settingsModal');
      if (!m || m.hidden) throw new Error('设置浮层未打开');
    })()`,
    cleanup: `(function(){
      var m = document.getElementById('settingsModal');
      if (m && !m.hidden) {
        var c = m.querySelector('[data-settings-close]');
        if (c) c.click(); else m.hidden = true;
      }
    })()`,
  },
  {
    name: 'SYSTEM 消息行 + 存储警告',
    setup: `(function(){
      var w = document.querySelector('#advMenu [data-page="works"]');
      if (w) w.click();
      var t = document.getElementById('toast');
      if (!t) throw new Error('toast 缺失');
      t.innerHTML = '<span>已加入我的游玩：SYSTEM 消息行文本</span>';
      t.classList.add('show');
      var sw = document.getElementById('storageWarn');
      if (!sw) throw new Error('storageWarn 缺失');
      sw.hidden = false;
    })()`,
    cleanup: `(function(){
      var t = document.getElementById('toast'); if (t) t.classList.remove('show');
      var sw = document.getElementById('storageWarn'); if (sw) sw.hidden = true;
    })()`,
  },
  {
    name: '空态（搜索无结果）',
    setup: `(async function(){
      var w = document.querySelector('#advMenu [data-page="works"]');
      if (!w) throw new Error('works 入口缺失');
      w.click();
      var s = document.getElementById('search');
      if (!s) throw new Error('搜索框缺失');
      s.value = 'zzz不存在的作品名zzz';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      for (var i = 0; i < 40; i += 1) {
        var e = document.getElementById('empty');
        if (e && !e.hidden && e.textContent.trim()) return true;
        await new Promise(function(r){ setTimeout(r, 100); });
      }
      throw new Error('空态未出现');
    })()`,
    cleanup: `(function(){
      var s = document.getElementById('search');
      if (s) { s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); }
    })()`,
  },
];

// 覆盖量下限：20 个状态、每状态数百处文本实例，实测基线 17328 处（见 .loop/contrast-report.md）；
// 低于 6000 说明渲染或审计逻辑坏了——正常改版不会让可见文字实例掉到三分之一以下。
const COVERAGE_FLOOR = 6000;

async function main() {
  const browser = findBrowser();
  // 锁必须先拿：绑端口与建 profile 都是破坏性准备，并发/残留实例会互删 profile 或 EADDRINUSE
  await acquireBrowserLock({ label: 'contrast-audit' });
  // profile 落在哪：宿主给了 scratch 目录就交给宿主回收（本机交互运行），
  // 否则按仓库约定落 .loop/tmp（CI 与无宿主环境），并由本脚本自己清掉。
  const scratchRoot = process.env.BOX_AGENT_SCRATCH_DIR;
  const profile = scratchRoot
    ? path.join(scratchRoot, 'galgame-contrast-' + process.pid + '-' + Date.now())
    : profileDir('contrast-' + process.pid + '-' + Date.now());
  if (scratchRoot) await mkdir(profile, { recursive: true });
  const server = startServer();
  await listenWithFallback(server);
  CDP_PORT = await pickFreePort(BASE_CDP_PORT);
  let child = null;
  let ws = null;
  let auditFailed = false;

  try {
    child = spawn(
      browser,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--no-first-run',
        ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
        `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${profile}`,
        '--window-size=1440,1100',
        `http://127.0.0.1:${PORT}/`,
      ],
      { stdio: 'ignore' },
    );

    const page = await getDebugPage(child);
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    const cdp = createCdp(ws);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');

    // 等待渲染与扩展库合并完成：判据与 verify 一致（__FULL_DATA_READY），
    // 再加「作品一览真的渲染出卡片」——只等标记会被空网格骗过去。
    const readyExpr = "window.__FULL_DATA_READY === true && document.querySelectorAll('#grid .card').length > 0";
    let firstReady = false;
    for (let i = 0; i < 240; i += 1) {
      try {
        if (await cdp.evaluate(readyExpr)) { firstReady = true; break; }
      } catch {}
      await sleep(250);
    }
    // 页面没就绪时继续审计只会得到空 DOM 的「全绿」，必须当作硬失败
    if (!firstReady) throw new Error('页面未就绪（60s 内 __FULL_DATA_READY 或 #grid .card 未就位），审计结果不可信');

    // 预置 4 种状态各 2 条，让「游玩记录」的存档槽、状态章与状态选项都参与审计。
    // 条目 id 直接取自已渲染的卡片，不依赖数据字段名；存储字段只认 s/t/u（normalizeEntry 的口径）。
    await cdp.evaluate(`(function(){
      var ids = [].slice.call(document.querySelectorAll('#grid .card')).slice(0, 8).map(function(c){ return c.dataset.id; });
      var pick = {};
      ['want','doing','done','drop'].forEach(function(s, k){
        for (var j = 0; j < 2; j += 1) {
          var id = ids[k * 2 + j];
          if (id) pick[String(id)] = { s: s, t: Date.now() - (k * 2 + j) * 864e5, u: Date.now() };
        }
      });
      localStorage.setItem('yuc_gl_mine_v1', JSON.stringify(pick));
      localStorage.removeItem('yuc_gl_deleted_v1');
    })()`);
    await cdp.send('Page.reload');
    for (let i = 0; i < 240; i += 1) {
      try {
        if (await cdp.evaluate(readyExpr)) break;
      } catch {}
      await sleep(250);
    }
    await sleep(300);

    // 关闭过渡/动画，避免采到中间色
    await cdp.evaluate(`(() => {
      const s = document.createElement('style');
      s.id = '__contrast_static';
      s.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}';
      document.head.appendChild(s);
    })()`);

    let failedStates = 0;
    const allItems = [];
    let totalText = 0;
    for (const st of STATES) {
      try {
        await cdp.evaluate(st.setup);
      } catch (err) {
        failedStates += 1;
        console.log(`  [跳过] ${st.name}：setup 失败 ${err.message.slice(0, 80)}`);
        continue;
      }
      await sleep(450);
      let res = null;
      try {
        res = await cdp.evaluate(AUDIT_FN);
      } catch (err) {
        failedStates += 1;
        console.log(`  [跳过] ${st.name}：审计失败 ${err.message.slice(0, 80)}`);
      }
      if (st.cleanup) {
        try { await cdp.evaluate(st.cleanup); } catch {}
        await sleep(250);
      }
      // setup 是空操作（弹窗没打开、容器被藏）时审计的是背景页，会给出假通过
      if (!res || !(res.total > 0)) {
        failedStates += 1;
        console.log(`  [失败] ${st.name}：该状态没有可审计文本（setup 可能未生效）`);
        continue;
      }
      totalText += res.total;
      for (const it of res.items) allItems.push({ state: st.name, ...it });
    }

    // 跨状态去重（同 selector+颜色组合只在最相关状态报一次）
    const seen = new Set();
    const uniq = [];
    for (const it of allItems) {
      const key = it.d + '|' + it.fg + '|' + it.bg + '|' + it.thr;
      if (seen.has(key)) continue;
      seen.add(key);
      uniq.push(it);
    }
    if (totalText < COVERAGE_FLOOR) {
      failedStates += 1;
      console.log(`  [失败] 仅覆盖 ${totalText} 处文本，低于下限 ${COVERAGE_FLOOR}，结论不可信`);
    }

    // ---- 输出报告 ----
    const fmt = (r) => r.toFixed(2);
    const issues = uniq.filter((x) => x.r < x.thr);
    const pass = uniq.length - issues.length;
    console.log(`\n[PC-98] 覆盖文字实例 ${totalText}，去重组合 ${uniq.length}：通过 ${pass}，不达标 ${issues.length}`);
    issues.sort((a, b) => a.r - b.r);
    const lines = [`\n## PC-98 暗色主题（不达标 ${issues.length} / 组合 ${uniq.length}）`];
    for (const it of issues) {
      const line = `- [${fmt(it.r)} < ${it.thr}] ${it.state}｜${it.d}｜"${it.t}"｜前景 ${it.fg} / 背景 ${it.bg}${it.img ? '（图片底纹，按最坏情况）' : ''}`;
      lines.push(line);
      console.log(line);
    }
    // 边缘可读（达标但余量 < 1.0）单独列出供参考
    const borderline = uniq.filter((x) => x.r >= x.thr && x.r < x.thr + 1);
    if (borderline.length) {
      lines.push(`\n### 边缘可读（达标但余量 < 1.0）`);
      for (const it of borderline) lines.push(`- [${fmt(it.r)}] ${it.state}｜${it.d}｜"${it.t}"｜前景 ${it.fg} / 背景 ${it.bg}`);
    }

    await mkdir(path.join(ROOT, '.loop'), { recursive: true });
    const header = `# 文字可见度审计报告\n\n生成时间：${new Date().toLocaleString('zh-CN')}\n标准：WCAG AA（正文 ≥ 4.5，大字 ≥ 3.0；大字 = ≥24px 或 ≥18.66px 且粗体）\n范围：PC-98 暗色单主题 × ${STATES.length} 种 UI 状态；图片底纹上的文字按最坏情况（芯片下垫纯黑/纯白）取最小值。\n局限：伪元素 content 文本未覆盖；图片实际像素不可预知，图片底纹结论为最坏情况。\n`;
    await writeFile(path.join(ROOT, '.loop', 'contrast-report.md'), header + lines.join('\n') + '\n', 'utf8');
    console.log(`\n报告已写入 .loop/contrast-report.md；不达标组合 ${issues.length} 个。`);
    if (CHECK) {
      auditFailed = issues.length > 0 || failedStates > 0;
      console.log(auditFailed
        ? `\n[check] 审计未通过：不达标 ${issues.length}，失败状态 ${failedStates}`
        : '\n[check] 审计通过');
    }
  } finally {
    try { ws && ws.close(); } catch {}
    server.close();
    killBrowserTree(child, profile);
    try { releaseBrowserLock(); } catch {}
    // profile 不由本脚本删除：宿主给了 scratch 目录时由宿主回收（见上），
    // CI runner 是一次性的，.loop/tmp 里的残留随 runner 一起消失。
    // 需要手工清理时删 .loop/tmp/contrast-* 即可（.loop 已 gitignore）。
    console.log(`\nprofile 目录（未删除，由宿主或 CI 回收）：${profile}`);
  }
  setImmediate(() => process.exit(auditFailed ? 1 : 0));
}

main().catch((err) => {
  console.error('审计异常：' + err.message);
  process.exitCode = 1;
  setImmediate(() => process.exit(1));
});
