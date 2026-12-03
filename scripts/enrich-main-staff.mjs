// 主库制作人员补齐：对「有 VNDB 映射且 sc/ar/mu 缺失」的条目，按 VNDB staff 角色回填。
// 只填空字段，不覆盖 Bangumi 已有值；默认 dry-run，加 --apply 写回。
//
// 用法：
//   node scripts/enrich-main-staff.mjs
//   node scripts/enrich-main-staff.mjs --apply
//
// 缓存：data/build/main-vndb-staff.json（按 Bangumi id 保存 VNDB staff 原始数组）

import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { sleep, writeFileAtomic } from './util.mjs';
import { parseWindow, parseMeta } from './window-data.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const MAIN = path.join(ROOT, 'data', 'galgames.js');
const VNDB = path.join(ROOT, 'data', 'vndb.js');
const CACHE = path.join(ROOT, 'data', 'build', 'main-vndb-staff.json');
const API = 'https://api.vndb.org/kana/vn';
const UA = 'galgame-library/2.0 (https://github.com/xyykmkefke/galgame-library)';
const APPLY = process.argv.includes('--apply');
const REFRESH = process.argv.includes('--refresh');
const BATCH = 10;
const DELAY = 1600;
const ROLE_FIELD = { scenario: 'sc', art: 'ar', music: 'mu' };


async function queryStaff(ids) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
        body: JSON.stringify({
          filters: ['or'].concat(ids.map((id) => ['id', '=', id])),
          fields: 'id,staff{id,name,original,role,note}',
          results: ids.length,
        }),
        signal: AbortSignal.timeout(60000),
      });
      if (res.status === 429) {
        console.warn('  限流，等待 60s');
        await sleep(60000);
        continue;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      if (!Array.isArray(json.results)) throw new Error('响应缺少 results 数组');
      return json.results;
    } catch (err) {
      if (attempt === 3) throw err;
      console.warn(`  重试 ${attempt}/2：${err.message}`);
      await sleep(attempt * 3000);
    }
  }
  // 429 连续耗尽后不能返回空数组：调用方会把 [] 当成「这位制作人员确实没有资料」
  // 写进缓存，之后 pending 永远不再包含它，形成静默的永久缺失。抛错让 main 以非 0 退出。
  throw new Error('制作人员请求失败：429 限流重试耗尽');
}

let staffDropped = 0;
function staffText(list, field) {
  const out = [];
  const seen = new Set();
  (list || []).forEach((s) => {
    if (!s || ROLE_FIELD[s.role] !== field) return;
    const name = String(s.original || s.name || '').trim()
      // VNDB 日文原名常带空格（川村 敏江），与 Bangumi 的无空格写法对齐；西文名保留空格
      .replace(/(?<=[\u3400-\u9fff\u3040-\u30ff])\s+(?=[\u3400-\u9fff\u3040-\u30ff])/g, '');
    const key = name.toLowerCase();
    if (!name || name.length > 60 || seen.has(key)) { if (name) staffDropped += 1; return; }
    seen.add(key);
    out.push(name);
  });
  // 按完整姓名累加，不再对 join 结果做 UTF-16 硬截断（会切出半个人名）。
  let text = '';
  for (const name of out) {
    const add = (text ? '、' : '') + name;
    if (text.length + add.length > 400) { staffDropped += 1; break; }
    text += add;
  }
  return text;
}

const raw = await readFile(MAIN, 'utf8');
const meta = parseMeta(raw);
const all = parseWindow(raw, 'GL_DATA');
const vmap = parseWindow(await readFile(VNDB, 'utf8'), 'GL_VNDB').map || {};

const missing = (x, field) => !x[field] || !String(x[field]).trim();
const targets = all
  .filter((x) => x.k !== 'off' && vmap[String(x.i)] && vmap[String(x.i)].v)
  .filter((x) => ['sc', 'ar', 'mu'].some((f) => missing(x, f)));
targets.sort((a, b) => (b.h || 0) - (a.h || 0));

let cache = {};
if (!REFRESH) {
  try { cache = JSON.parse(await readFile(CACHE, 'utf8')); } catch { /* 首次运行 */ }
}

console.log(`待补制作人员（有 VNDB 映射）：${targets.length} 条`);

const pending = targets.filter((x) => {
  if (REFRESH) return true;
  const cur = cache[String(x.i)];
  if (!cur) return true;
  // 映射被重匹配改号后，旧缓存是另一部作品的 staff；按 v 复核，不一致必须重抓。
  return String(cur.v) !== String(vmap[String(x.i)].v);
});
const ids = pending.map((x) => vmap[String(x.i)].v);
let fetched = 0;
for (let i = 0; i < ids.length; i += BATCH) {
  const chunk = ids.slice(i, i + BATCH);
  const results = await queryStaff(chunk);
  const byId = new Map(results.map((r) => [String(r.id), Array.isArray(r.staff) ? r.staff : []]));
  const missingIds = [];
  chunk.forEach((vid, j) => {
    const owner = pending[i + j];
    // 未被返回的 id 不能写空 staff（会被当成「确实没有资料」永久缓存），留待下轮重试。
    if (!byId.has(vid)) { missingIds.push(vid); return; }
    cache[String(owner.i)] = { v: vid, staff: byId.get(vid) };
  });
  if (missingIds.length) console.warn(`  ${missingIds.length} 个 VNDB id 未被返回（未缓存）：${missingIds.slice(0, 5).join(', ')}`);
  fetched += chunk.length - missingIds.length;
  await writeFileAtomic(CACHE, JSON.stringify(cache), 'utf8');
  console.log(`  已抓取 ${fetched}/${ids.length}`);
  if (i + BATCH < ids.length) await sleep(DELAY);
}

const stats = { sc: 0, ar: 0, mu: 0 };
const changes = [];
for (const x of targets) {
  const entry = cache[String(x.i)];
  if (!entry || !entry.staff || !entry.staff.length) continue;
  const patch = {};
  for (const field of ['sc', 'ar', 'mu']) {
    if (!missing(x, field)) continue;
    const text = staffText(entry.staff, field);
    if (text) patch[field] = text;
  }
  if (!Object.keys(patch).length) continue;
  Object.keys(patch).forEach((k) => { stats[k] += 1; });
  changes.push({ id: x.i, name: x.cn || x.n, patch });
  if (APPLY) Object.assign(x, patch);
}

console.log(`\n可补条目：${changes.length} 条`);
console.log(`字段命中：剧本 ${stats.sc} · 原画 ${stats.ar} · 音乐 ${stats.mu}`);
changes.slice(0, 15).forEach((c) => {
  console.log(`  [${c.id}] ${c.name} -> ${JSON.stringify(c.patch).slice(0, 160)}`);
});

if (!APPLY) {
  console.log('\n预演完成，未写数据。确认后运行：node scripts/enrich-main-staff.mjs --apply');
  process.exit(0);
}
// 没有可补条目就不写盘：否则每次都会重写整份主库、只为记一个空的时间戳，
// 让「跑一遍补全」看起来像数据更新（与 build-pinyin 的空写问题同源）。
if (!changes.length) {
  console.log('\n无新增，未写数据');
  process.exit(0);
}

// 写前自检：本脚本用模板整份重写主库，只允许「规模不变、只含 GL_META/GL_DATA、
// changes 都指向现有条目」。任一不满足就拒绝，避免解析口径漂移时写出残缺主库。
if (all.length !== Number(meta.count)) {
  throw new Error(`主库条数 ${all.length} 与 meta.count ${meta.count} 不一致，拒绝重写`);
}
const globals = [...new Set([...raw.matchAll(/window\.(GL_[A-Z_]+)/g)].map((m) => m[1]))].sort();
if (globals.join(',') !== 'GL_DATA,GL_META') {
  throw new Error(`主库包含意外的全局变量（${globals.join(', ')}），拒绝重写`);
}
const allIds = new Set(all.map((x) => String(x.i)));
changes.forEach((c) => {
  if (!allIds.has(String(c.id))) throw new Error(`待写条目 ${c.id} 不在主库，拒绝重写`);
});
if (staffDropped) console.warn(`提示：${staffDropped} 个姓名因过长/重复/超 400 字被跳过`);

const counts = changes.reduce((acc, c) => {
  Object.keys(c.patch).forEach((k) => { acc[k] = (acc[k] || 0) + 1; });
  return acc;
}, {});
meta.vndbStaffFilled = { at: new Date().toISOString(), ...counts };
const content = '// 由 scripts/fetch-games.mjs 生成，请勿手动修改\n' +
  `window.GL_META = ${JSON.stringify(meta)};\n` +
  `window.GL_DATA = ${JSON.stringify(all)};\n`;
await mkdir(path.dirname(CACHE), { recursive: true });
await writeFileAtomic(MAIN, content, 'utf8');
console.log(`\n已写回：${changes.length} 条`);
