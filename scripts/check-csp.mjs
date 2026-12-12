// CSP 内联脚本哈希门禁：index.html 去掉 script-src 的 'unsafe-inline' 之后，
// 每个内联 <script> 必须有一条 'sha256-…' 哈希在 <meta http-equiv="Content-Security-Policy"> 里。
// 内联脚本只要改一个字符哈希就失效，而失效的表现是「页面静默不执行」——
// 所以必须有门禁：哈希与脚本内容逐一比对，不一致就以非 0 退出。
// 用法：node scripts/check-csp.mjs [--write]
//   --write：按当前脚本内容重算哈希并写回 meta CSP；写完按**磁盘上的内容**重新判定一遍
//            （否则打印的是写盘前的旧状态，会出现「写成功了却仍然 FAIL 退出 1」）。
//
// 口径说明：
// - 只管内联脚本（没有 src 的 <script>）；<script src> 由 'self' / jsDelivr 主机名放行，不需要哈希。
// - 哈希按浏览器口径计算：HTML 解析器先把输入流里的 CRLF / 单独 CR 归一成 LF，
//   所以这里对脚本正文做同样的归一后再取 sha256（index.html 是 CRLF 文件，不归一会全部失配）。
// - <script type="application/ld+json"> 这类数据块也一并算哈希：浏览器不执行它，
//   多一条用不上的哈希没有任何副作用，但脚本一旦改动仍能被门禁抓到。
// - 顺带检查内联事件属性（onload= / onerror= …）：'unsafe-inline' 去掉后它们会被浏览器直接拒绝，
//   页面不报错只是功能失效，属于最容易静默回归的一类改动。

import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const FILE = path.join(ROOT, 'index.html');

// 这个工具只认 --write：拼错的开关不能被当成「没传」
const ARGS = process.argv.slice(2);
const UNKNOWN = ARGS.filter((a) => a !== '--write');
if (UNKNOWN.length) {
  console.error('未知开关：' + UNKNOWN.join(' ') + '（只接受 --write）');
  process.exit(1);
}
const WRITE = ARGS.includes('--write');

const HASH_RE = /^'(sha256|sha384|sha512)-([A-Za-z0-9+/=]+)'$/;

// 按一份 HTML 文本做全部判定；写盘后要用磁盘内容重跑一遍，所以收成函数。
function analyze(html) {
  const fails = [];

  // ---------- meta CSP 与 script-src ----------
  const meta = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i);
  if (!meta) return { fatal: 'FAIL  未找到 <meta http-equiv="Content-Security-Policy">' };
  const directives = meta[1].split(';').map((d) => d.trim()).filter(Boolean);
  const scriptSrcIdx = directives.findIndex((d) => /^script-src(\s|$)/i.test(d));
  if (scriptSrcIdx < 0) return { fatal: 'FAIL  CSP 里没有 script-src 指令' };
  const tokens = directives[scriptSrcIdx].split(/\s+/).slice(1);
  const hashTokens = tokens.filter((t) => HASH_RE.test(t));
  const cspHashes = hashTokens.map((t) => t.match(HASH_RE)[2]);
  const otherAlgo = hashTokens.filter((t) => !t.startsWith("'sha256-"));
  if (otherAlgo.length) fails.push('script-src 含非 sha256 哈希（本门禁只算 sha256）：' + otherAlgo.join(' '));
  if (tokens.includes("'unsafe-inline'")) fails.push("script-src 仍含 'unsafe-inline'，内联哈希门禁形同虚设");
  if (!tokens.includes("'self'")) fails.push("script-src 缺 'self'，同源 <script src> 会被拒");

  // ---------- 内联脚本 ----------
  const inline = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    if (/\ssrc\s*=/i.test(attrs)) continue;                       // 外链脚本不需要哈希
    const type = (attrs.match(/\btype\s*=\s*"([^"]*)"/i) || [])[1] || '';
    const text = m[2].replace(/\r\n?/g, '\n');                    // 与 HTML 解析器的换行归一保持一致
    const hash = createHash('sha256').update(text, 'utf8').digest('base64');
    inline.push({
      no: inline.length + 1,
      type: type || '（无 type，经典脚本）',
      bytes: Buffer.byteLength(text, 'utf8'),
      hash,
    });
  }
  if (!inline.length) fails.push('index.html 里没有内联 <script>，本门禁的前提不成立');

  const want = inline.map((x) => x.hash);
  const missing = want.filter((h) => !cspHashes.includes(h));      // 脚本没有对应哈希
  const stale = cspHashes.filter((h) => !want.includes(h));       // CSP 里的哈希对不上任何脚本
  if (missing.length) fails.push('内联脚本在 script-src 里没有对应哈希：' + missing.map((h) => `'sha256-${h}'`).join(' '));
  if (stale.length) fails.push('script-src 里的哈希对不上任何内联脚本：' + stale.map((h) => `'sha256-${h}'`).join(' '));

  // ---------- 内联事件属性（'unsafe-inline' 去掉后会被浏览器拒绝） ----------
  // 内联事件属性：on<小写名>=值。值带引号或不带都要抓（onerror=alert(1) 同样会被 CSP 拦掉）。
  // 必须大小写敏感：带 i 时 `var onlyMineBtn = $(...)`、`var onWorks = ...` 这类驼峰标识符会被误判
  // （2026-12-12 审查）；HTML 事件属性名规范上都是小写，onClick 这类写法不在覆盖内。
  const handlerAttrs = [...html.matchAll(/\son[a-z]+\s*=\s*(?:["']|[^\s>])/g)].map((x) => x[0].trim().replace(/\s*=\s*(?:["']|[^\s>])$/, ''));
  if (handlerAttrs.length) {
    fails.push('仍有内联事件属性（需改成事件委托）：' + [...new Set(handlerAttrs)].join(', '));
  }

  return { meta, directives, scriptSrcIdx, tokens, cspHashes, otherAlgo, inline, want, handlerAttrs, fails };
}

let html = await readFile(FILE, 'utf8');
let state = analyze(html);
if (state.fatal) {
  console.error(state.fatal);
  process.exit(1);
}

// ---------- --write：重算哈希写回 meta CSP ----------
if (WRITE) {
  if (state.otherAlgo.length) {
    console.error('[write] 存在非 sha256 哈希，先人工清理再重跑');
    process.exit(1);
  }
  const keep = state.tokens.filter((t) => !HASH_RE.test(t) && t !== "'unsafe-inline'");
  const fresh = state.want.map((h) => `'sha256-${h}'`);
  const selfIdx = keep.indexOf("'self'");
  const rebuilt = selfIdx >= 0
    ? [...keep.slice(0, selfIdx + 1), ...fresh, ...keep.slice(selfIdx + 1)]
    : [...fresh, ...keep];
  const nextDirectives = state.directives.slice();
  nextDirectives[state.scriptSrcIdx] = ['script-src', ...rebuilt].join(' ');
  const nextCsp = nextDirectives.join('; ');
  if (nextCsp === state.meta[1]) {
    console.log('[write] script-src 已是最新，未写盘');
  } else {
    const before = state.meta[0];
    const after = before.replace(/content="[^"]*"/, 'content="' + nextCsp + '"');
    if (after === before) {
      console.error('[write] 定位 meta content 失败，未写盘');
      process.exit(1);
    }
    const out = html.slice(0, state.meta.index) + after + html.slice(state.meta.index + before.length);
    await writeFile(FILE, out, 'utf8');
    console.log('[write] 已写回 index.html：' + ['script-src', ...rebuilt].join(' '));
    // 写完按磁盘上的内容重新判定一遍：避免「写成功但最终判定仍按旧内容」，
    // 也顺带覆盖「写盘后哈希仍失配」的情况。
    html = await readFile(FILE, 'utf8');
    state = analyze(html);
    if (state.fatal) {
      console.error(state.fatal);
      process.exit(1);
    }
    console.log('[write] 复核：' + (state.fails.length ? '写盘后仍有 ' + state.fails.length + ' 项不通过' : '磁盘上的哈希与内联脚本一致'));
  }
}

// ---------- 输出 ----------
console.log(`script-src：${state.directives[state.scriptSrcIdx]}`);
state.inline.forEach((x) => {
  const ok = state.cspHashes.includes(x.hash);
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} 内联脚本 #${x.no} · ${x.type} · ${x.bytes} 字节 · 'sha256-${x.hash}'`);
});
console.log(`内联脚本 ${state.inline.length} 个，CSP 哈希 ${state.cspHashes.length} 条，内联事件属性 ${state.handlerAttrs.length} 处`);

if (state.fails.length) {
  state.fails.forEach((f) => console.log('FAIL  ' + f));
  console.log(`\n通过 0/${state.fails.length} 项`);
  process.exit(1);
}
console.log('\nPASS  CSP 内联脚本哈希与 index.html 一致');
