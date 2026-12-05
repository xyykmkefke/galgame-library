// 把 A5 探测结果（data/build/vndb-rematch.json）合并回 data/vndb.js。
// 只接受 ok=true 且有 VNDB id 的条目；不动已匹配条目。默认 dry-run，加 --apply 写回。
//
// 用法：
//   node scripts/apply-vndb-rematch.mjs
//   node scripts/apply-vndb-rematch.mjs --apply

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseWindow } from './window-data.mjs';
import { writeFileAtomic } from './util.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const MAIN = path.join(ROOT, 'data', 'galgames.js');
const VNDB = path.join(ROOT, 'data', 'vndb.js');
const REMATCH = path.join(ROOT, 'data', 'build', 'vndb-rematch.json');
const OFFLINE = path.join(ROOT, 'data', 'build', 'vndb-offline-match.json');
const CORRECTIONS = path.join(ROOT, 'data', 'vndb-corrections.json');
const APPLY = process.argv.includes('--apply');

const raw = await readFile(VNDB, 'utf8');
const vndb = parseWindow(raw, 'GL_VNDB');
const main = parseWindow(await readFile(MAIN, 'utf8'), 'GL_DATA');
if (!existsSync(REMATCH)) {
  console.error(`缺少探测缓存 ${REMATCH}，请先运行 node scripts/rematch-main-vndb.mjs`);
  process.exit(1);
}
const rematch = JSON.parse(await readFile(REMATCH, 'utf8'));
const offline = existsSync(OFFLINE) ? JSON.parse(await readFile(OFFLINE, 'utf8')) : {};
const corrections = existsSync(CORRECTIONS) ? JSON.parse(await readFile(CORRECTIONS, 'utf8')) : {};
const rejectIds = new Set(Object.keys(corrections.reject || {}));
const replaceMap = corrections.replace || {};
const acceptMap = corrections.accept || {};

// 修正表自校验：同一 id 不能既 reject 又 replace/accept（否则先删后写会复活），
// 也不能同时出现在 replace 与 accept（replace 先占 v，accept 再覆盖，计数与占位都会错），
// 目标值必须是合法 VNDB id。
const rejectConflicts = [...rejectIds].filter((id) => replaceMap[id] || acceptMap[id]);
const overlapConflicts = Object.keys(replaceMap).filter((id) => acceptMap[id]);
const fixConflicts = [...new Set([...rejectConflicts, ...overlapConflicts])];
const badFixes = [...Object.entries(replaceMap), ...Object.entries(acceptMap)]
  .filter(([, fix]) => !/^v\d+$/.test(String((fix && fix.v) || '')))
  .map(([id, fix]) => `${id}→${fix && fix.v}`);
if (fixConflicts.length || badFixes.length) {
  if (fixConflicts.length) console.error(`修正表冲突（reject 与 replace/accept 并存，或 replace 与 accept 同时出现）：${fixConflicts.join(', ')}`);
  if (badFixes.length) console.error(`修正表目标不是合法 VNDB id：${badFixes.join(', ')}`);
  process.exit(1);
}

const mainIds = new Set(main.map((x) => String(x.i)));

function collect(source) {
  const seen = new Set();
  const added = [];
  for (const [id, hit] of Object.entries(source)) {
    if (!hit || !hit.ok || !hit.v) continue;
    if (!/^v\d+$/.test(String(hit.v))) continue;
    if (rejectIds.has(id)) continue;
    // 人工结论优先：replace / accept 的条目由修正表决定，探测/离线结果不得抢占
    if (acceptMap[id] || replaceMap[id]) continue;
    if (!mainIds.has(id)) continue;
    if (vndb.map[id] && vndb.map[id].v) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    added.push({ id, hit, name: (main.find((x) => String(x.i) === id) || {}).cn || '' });
  }
  return added;
}

const addedRematch = collect(rematch);
const addedOffline = collect(offline);
const pending = new Map();
[...addedRematch, ...addedOffline].forEach((a) => {
  if (!pending.has(a.id)) pending.set(a.id, a);
});
const added = [...pending.values()];

const removed = [...rejectIds].filter((id) => vndb.map[id]);
const replaced = Object.entries(replaceMap)
  .filter(([id, fix]) => vndb.map[id] && vndb.map[id].v !== fix.v)
  .map(([id, fix]) => ({ id, from: vndb.map[id].v, to: fix.v }));
const accepted = Object.entries(acceptMap)
  .filter(([id, fix]) => !(vndb.map[id] && vndb.map[id].v === fix.v));

console.log(`可新增 VNDB 匹配：${added.length} 条（A5 探测 ${addedRematch.length}，离线标题 ${addedOffline.length}）`);
added.slice(0, 20).forEach((a) => console.log(`  [${a.id}] ${a.name} -> ${a.hit.t} (${a.hit.v}, ${a.hit.d || '无日期'})`));
if (removed.length) console.log(`人工修正删除 ${removed.length} 条：${removed.join(', ')}`);
if (replaced.length) console.log(`人工修正替换 ${replaced.length} 条：${replaced.map((x) => `${x.id} ${x.from} → ${x.to}`).join(', ')}`);
if (accepted.length) console.log(`人工确认新增 ${accepted.length} 条：${accepted.map(([id, fix]) => `${id} → ${fix.v}`).join(', ')}`);

if (!added.length && !removed.length && !replaced.length && !accepted.length) {
  console.log('无变更');
  process.exit(0);
}
if (!APPLY) {
  console.log('\n预演完成，未写数据。确认后运行：node scripts/apply-vndb-rematch.mjs --apply');
  process.exit(0);
}

// 映射条目字段统一在这里构造：replace / accept / 探测新增三处共用，避免字段口径各自漂移
function mapEntry(src, length) {
  return {
    v: src.v,
    r: Number(src.r) || 0,
    l: Number(length) || 0,
    d: src.d || '',
    t: src.t || '',
    dv: src.dv || '',
    vc: Number(src.vc) || 0,
  };
}

removed.forEach((id) => { delete vndb.map[id]; });

// VNDB 作品唯一性：同一个 v 不能分配给多条主库。先把现有映射全部登记（含本次
// 会被 replace/accept 的条目与 no-op 条目），再按 replace → 探测新增 → accept 的顺序
// 贪心占用；claimV 允许 owner === id（自身复用）。此前排除 changedIds，会让
// 「accept 已是目标 v」的 no-op 条目不占位，后续 added 可再分配同一个 v。
const takenV = new Map();
Object.entries(vndb.map).forEach(([id, e]) => {
  if (e && e.v) takenV.set(String(e.v), id);
});
const vConflicts = [];
const claimV = (id, v) => {
  const owner = takenV.get(v);
  if (owner && owner !== id) { vConflicts.push(`${id} 与 ${owner} 争用 ${v}`); return false; }
  takenV.set(v, id);
  return true;
};

let replaceApplied = 0;
Object.entries(replaceMap).forEach(([id, fix]) => {
  if (!mainIds.has(id)) return;
  if (!claimV(id, String(fix.v))) return;
  const prev = vndb.map[id];
  // 修正表可以给「当前未映射」的条目指定目标：此前要求 prev 存在，replace 会被静默跳过，
  // 随后 check-data 报「修正未应用」。
  // 修正表不记录时长；缺省时沿用 enrich-vndb-lengths 已补的值，别每次 apply 都清零
  vndb.map[id] = mapEntry(fix, fix.l != null ? fix.l : (prev && prev.l) || 0);
  replaceApplied += 1;
});

const appliedAdded = new Set();
added.forEach(({ id, hit }) => {
  if (!claimV(id, String(hit.v))) return;
  vndb.map[id] = mapEntry(hit, 0);
  appliedAdded.add(id);
});

// 人工 accept 最后落地：即使探测/离线先写入，也以修正表为准
let acceptApplied = 0;
Object.entries(acceptMap).forEach(([id, fix]) => {
  // 主库已移除的条目不能再写入，否则 check-data 报孤儿映射（off 条目映射是合法状态）
  if (!mainIds.has(id)) return;
  const prev = vndb.map[id];
  if (prev && prev.v === fix.v) return;
  if (!claimV(id, String(fix.v))) return;
  vndb.map[id] = mapEntry(fix, fix.l != null ? fix.l : (prev && prev.l) || 0);
  acceptApplied += 1;
});
if (vConflicts.length) {
  console.warn(`VN 冲突跳过 ${vConflicts.length} 条：${vConflicts.slice(0, 5).join('；')}`);
  // 冲突说明有不变量没被满足：仍写已确认的部分，但必须让外层知道这次不完整。
  process.exitCode = 1;
}

const srcOf = new Map();
addedRematch.forEach((a) => { if (!srcOf.has(a.id)) srcOf.set(a.id, 'rematch'); });
addedOffline.forEach((a) => { if (!srcOf.has(a.id)) srcOf.set(a.id, 'offline'); });
const srcCount = { rematch: 0, offline: 0 };
srcOf.forEach((v, id) => { if (appliedAdded.has(id)) srcCount[v] += 1; });

vndb.meta = Object.assign({}, vndb.meta, {
  matched: Object.keys(vndb.map).length,
  rematchAt: new Date().toISOString(),
  rematchTried: Object.keys(rematch).length,
  rematchAdded: (Number(vndb.meta.rematchAdded) || 0) + srcCount.rematch,
  offlineAt: new Date().toISOString(),
  offlineAdded: (Number(vndb.meta.offlineAdded) || 0) + srcCount.offline,
  correctedAt: new Date().toISOString(),
  correctedReject: (Number(vndb.meta.correctedReject) || 0) + removed.length,
  correctedReplace: (Number(vndb.meta.correctedReplace) || 0) + replaceApplied,
  acceptedManually: (Number(vndb.meta.acceptedManually) || 0) + acceptApplied,
});
// 旧版本曾写入 offlineTried（只统计命中数，语义不准），清掉避免误读
delete vndb.meta.offlineTried;
const content = '// 由 scripts/fetch-vndb.mjs 生成，请勿手动修改\n' +
  'window.GL_VNDB = ' + JSON.stringify(vndb) + ';\n';
await writeFileAtomic(VNDB, content, 'utf8');
console.log(`\n已写回 ${VNDB}：+${added.length} 条，累计匹配 ${vndb.meta.matched}`);
