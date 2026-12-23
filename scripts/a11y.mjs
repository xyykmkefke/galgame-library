// 无障碍（a11y）扫描：启动本地静态服务 + 无头浏览器，注入 axe-core 扫描 WCAG 2 A/AA。
// `--check` 为硬门禁（CI 与本地均执行）：有 violation 即非零退出；不带 --check 时仅输出报告。
//   --check  存在 critical / serious 级 violations 时以 1 退出（预留门禁；本仓 CI 当前用报告模式）
//   --keep   保留临时浏览器 profile，便于排查
//
// 思路：axe-core 是纯前端库，读 node_modules/axe-core/axe.min.js 源码经 CDP
// Runtime.evaluate 注入页面（不经过 <script> 标签，故不受页面 CSP script-src 限制），
// 再在页面里跑 axe.run(document, {runOnly: wcag2a/wcag2aa}) 收集 violations。
// 静态服务 / 浏览器 / profile / 跨仓浏览器锁复用本仓 scripts 下的 profile-dir.mjs、
// browser-lock.mjs、util.mjs，启动与清理方式与 verify.mjs / contrast-audit.mjs 同一套；
// 端口与 verify（8792/9338）、contrast-audit（8794/9340）错开，避免并行互抢。
import http from 'node:http';
import net from 'node:net';
import { readFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { profileDir } from './profile-dir.mjs';
import { acquireBrowserLock, releaseBrowserLock } from './browser-lock.mjs';
import { sleep } from './util.mjs';

// 只认 --check / --keep；拼错的开关不能被当成「没传」而静默降级。
const ARGS = process.argv.slice(2);
const UNKNOWN = ARGS.filter((a) => a !== '--check' && a !== '--keep');
if (UNKNOWN.length) {
  console.error('未知开关：' + UNKNOWN.join(' ') + '（只接受 --check / --keep）');
  process.exit(1);
}
const CHECK = ARGS.includes('--check');
const KEEP = ARGS.includes('--keep');

const ROOT = path.resolve(import.meta.dirname, '..');
const BASE_PORT = Number(process.env.GL_A11Y_PORT) || 8796;
const BASE_CDP_PORT = Number(process.env.GL_A11Y_CDP_PORT) || 9342;
let PORT = BASE_PORT;
let CDP_PORT = BASE_CDP_PORT;
const TIMEOUT_MS = 30000;

// 浏览器候选与 verify / contrast-audit 保持一致：CHROME_PATH > Windows Edge/Chrome > Linux Chrome/Chromium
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

// 默认用 BASE_PORT，被占用就向后顺延几个。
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

// 与 verify / contrast-audit 同一套取页方式：固定调试端口 + HTTP 轮询 /json。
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

// 只用 pid 版 taskkill 会漏杀 launcher 模式下的浏览器，与 verify 同因由。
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

// axe.min.js 一次性读入；SPA 换 hash 不重载文档，全局 axe 注入一次即可。
const AXE_SRC = await readFile(path.join(ROOT, 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');

async function ensureAxe(cdp) {
  const t = await cdp.evaluate('typeof window.axe');
  if (t === 'object' || t === 'function') return;
  await cdp.evaluate(AXE_SRC);
  const t2 = await cdp.evaluate('typeof window.axe');
  if (t2 !== 'object' && t2 !== 'function') throw new Error('axe 注入失败（typeof window.axe=' + t2 + '）');
}

async function waitFor(cdp, expr, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await cdp.evaluate(expr)) return true;
    } catch {}
    await sleep(200);
  }
  return false;
}

// 在页面内跑 axe，返回精简后的 violations（目标选择器取前 3 个，避免超长）。
async function scan(cdp) {
  return cdp.evaluate(`(async () => {
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] } });
    return r.violations.map((v) => ({
      id: v.id,
      impact: v.impact || 'unknown',
      help: v.help,
      helpUrl: v.helpUrl,
      count: v.nodes.length,
      targets: v.nodes.slice(0, 3).map((n) => Array.isArray(n.target) ? n.target.join(' ') : String(n.target)),
      sampleHtml: v.nodes[0] ? String(v.nodes[0].html).slice(0, 160) : '',
    }));
  })()`);
}

// 三个视图：作品一览（#/）+ 详情对话框 + 数据统计页。切换全程只改 hash / 点菜单，不重载文档。
function buildViews(cdp) {
  return [
    {
      name: '作品一览（#/）',
      go: async () => {
        await cdp.evaluate(`(() => {
          var b = document.querySelector('#advMenu [data-page="works"]');
          if (b) b.click();
          if (location.hash) location.hash = '';
        })()`);
        const ok = await waitFor(cdp,
          `!document.getElementById('page-works').hidden && document.querySelectorAll('#grid .card').length > 0`);
        if (!ok) throw new Error('作品一览未就绪（卡片未渲染）');
        await sleep(400);
      },
    },
    {
      name: '详情视图（d=<id>）',
      go: async () => {
        const opened = await cdp.evaluate(`(() => {
          var c = document.querySelector('#grid .card');
          if (!c) return false;
          c.click();
          return true;
        })()`);
        if (!opened) throw new Error('无卡片可打开详情');
        const ok = await waitFor(cdp,
          `document.getElementById('modal').hidden === false && document.getElementById('modalTitle').textContent.trim().length > 0`);
        if (!ok) throw new Error('详情对话框未打开');
        await sleep(500);
      },
    },
    {
      name: '数据统计视图（tab=stats）',
      go: async () => {
        await cdp.evaluate(`(() => {
          var b = document.querySelector('#advMenu [data-page="stats"]');
          if (b) b.click();
        })()`);
        const ok = await waitFor(cdp,
          `document.getElementById('statsModal').hidden === false && document.getElementById('statsModal').textContent.trim().length > 0`);
        if (!ok) throw new Error('数据统计页未打开');
        await sleep(500);
      },
    },
  ];
}

const IMPACT_ORDER = ['critical', 'serious', 'moderate', 'minor'];

async function main() {
  const browser = findBrowser();
  // 锁必须先拿：绑端口与建 profile 都是破坏性准备，并发/残留实例会互删 profile 或 EADDRINUSE。
  await acquireBrowserLock({ label: 'galgame-a11y' });
  // profile 落在哪：宿主给了 scratch 目录就交给宿主回收（本机交互运行），
  // 否则按仓库约定落 .loop/tmp（CI 与无宿主环境），运行完按 --keep 决定是否清理。
  const scratchRoot = process.env.BOX_AGENT_SCRATCH_DIR;
  const profile = scratchRoot
    ? path.join(scratchRoot, 'galgame-a11y-' + process.pid + '-' + Date.now())
    : profileDir('galgame-a11y-' + process.pid + '-' + Date.now());
  if (scratchRoot) await mkdir(profile, { recursive: true });

  const server = startServer();
  await listenWithFallback(server);
  CDP_PORT = await pickFreePort(BASE_CDP_PORT);
  let child = null;
  let ws = null;
  let scanFailed = false;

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

    // 等待渲染与扩展库合并完成：判据与 verify / contrast-audit 一致（__FULL_DATA_READY + 卡片已渲染）。
    const readyExpr = "window.__FULL_DATA_READY === true && document.querySelectorAll('#grid .card').length > 0";
    let firstReady = false;
    for (let i = 0; i < 240; i += 1) {
      try {
        if (await cdp.evaluate(readyExpr)) { firstReady = true; break; }
      } catch {}
      await sleep(250);
    }
    if (!firstReady) throw new Error('页面未就绪（60s 内 __FULL_DATA_READY 或 #grid .card 未就位），扫描结果不可信');

    await ensureAxe(cdp);

    const views = buildViews(cdp);
    const perView = [];
    for (const v of views) {
      try {
        await v.go();
      } catch (err) {
        scanFailed = true;
        console.log(`\n== ${v.name}：无法进入视图（${err.message.slice(0, 80)}）`);
        perView.push({ name: v.name, violations: [], failed: true });
        continue;
      }
      const violations = await scan(cdp);
      perView.push({ name: v.name, violations });
    }

    // ---- 汇总输出：按视图打印，再给全局分级 tally ----
    const tally = { critical: 0, serious: 0, moderate: 0, minor: 0, unknown: 0 };
    for (const { name, violations, failed } of perView) {
      if (failed) continue;
      console.log(`\n== ${name}：${violations.length} 类 violation`);
      const sorted = [...violations].sort(
        (a, b) => IMPACT_ORDER.indexOf(a.impact) - IMPACT_ORDER.indexOf(b.impact),
      );
      for (const v of sorted) {
        tally[v.impact] = (tally[v.impact] || 0) + 1;
        console.log(`  [${v.impact}] ${v.id} ×${v.count} —— ${v.help}`);
        for (const t of v.targets) console.log(`      选择器：${t}`);
        console.log(`      参考：${v.helpUrl}`);
      }
      if (!violations.length) console.log('  （无）');
    }

    const total = perView.reduce((n, v) => n + v.violations.length, 0);
    console.log(
      `\n汇总：${total} 类 violation —— critical ${tally.critical} / serious ${tally.serious} / `
      + `moderate ${tally.moderate} / minor ${tally.minor}` + (tally.unknown ? ` / unknown ${tally.unknown}` : ''),
    );

    const blocking = tally.critical + tally.serious;
    if (CHECK) {
      if (blocking > 0 || scanFailed) {
        console.error(`\nFAIL：${blocking} 类 critical/serious violation${scanFailed ? '（且有视图未能进入）' : ''}（--check 门禁不通过）`);
        process.exitCode = 1;
      } else {
        console.log('\nPASS：无 critical/serious violation');
      }
    } else {
      console.log(`\n（报告模式，未启用 --check：critical/serious 共 ${blocking} 类，仅记录不阻断）`);
    }
  } finally {
    try { if (ws) ws.close(); } catch {}
    server.close();
    killBrowserTree(child, profile);
    try { releaseBrowserLock(); } catch {}
    // profile 清理：scratch 由宿主回收；.loop/tmp 的残留默认删除，--keep 时保留排查。
    if (!scratchRoot && !KEEP) {
      await sleep(400);
      try { await rm(profile, { recursive: true, force: true }); }
      catch (err) { console.log(`提示：profile 清理失败（可忽略）: ${err && err.code ? err.code : err}`); }
    } else {
      console.log(`\nprofile 目录（保留）：${profile}`);
    }
  }
  setImmediate(() => process.exit(process.exitCode || 0));
}

main().catch((err) => {
  console.error('a11y 扫描异常：' + err.message);
  process.exitCode = 1;
  setImmediate(() => process.exit(1));
});