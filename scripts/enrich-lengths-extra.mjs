// 给扩展库与新作索引补 VNDB 时长（minutes），让「时长筛选」和「我的时长」覆盖这两块。
//
// 背景：主库映射的时长由 enrich-vndb-lengths.mjs 补；扩展库 1800 条、新作索引 1336 条
// 从未取过 length_minutes，时长筛选对它们完全失效（新作更是 0 条有时长）。
//
// 用法：
//   node scripts/enrich-lengths-extra.mjs           预演，只统计
//   node scripts/enrich-lengths-extra.mjs --apply   写回 data/vndb-extra.js 与 data/recent-extra.js
//
// 注意：VNDB `/vn` 的 length 是 1–5 枚举，必须用 length_minutes。

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseWindow } from './window-data.mjs';
import { sleep, chunk, writeFileAtomic } from './util.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const EXTRA = path.join(ROOT, 'data', 'vndb-extra.js');
const RECENT = path.join(ROOT, 'data', 'recent-extra.js');
const API = 'https://api.vndb.org/kana/vn';
const UA = 'galgame-library/2.0 (https://github.com/xyykmkefke/galgame-library)';
const APPLY = process.argv.includes('--apply');
const BATCH = 50;
const DELAY_MS = 1600;

const extraRaw = await readFile(EXTRA, 'utf8');
const extra = parseWindow(extraRaw, 'GL_VNDB_EXTRA');
const recentRaw = await readFile(RECENT, 'utf8');
const recent = parseWindow(recentRaw, 'GL_RECENT');

const targets = [];
extra.list.forEach((x) => { if (!x.l && x.vx) targets.push({ x, vx: String(x.vx), group: 'extra' }); });
recent.list.forEach((x) => { if (!x.l && x.vx) targets.push({ x, vx: String(x.vx), group: 'recent' }); });
console.log(`扩展库 ${extra.list.length} 条中缺时长 ${extra.list.filter((x) => !x.l).length}；新作 ${recent.list.length} 条中缺时长 ${recent.list.filter((x) => !x.l).length}`);
console.log(`待查 ${targets.length} 个 VNDB id`);

const byVn = new Map();
const batches = chunk(targets, BATCH);
for (let i = 0; i < batches.length; i += 1) {
  const ids = batches[i].map((t) => t.vx);
  const filter = ids.length === 1 ? ['id', '=', ids[0]] : ['or'].concat(ids.map((v) => ['id', '=', v]));
  let json = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
        body: JSON.stringify({ filters: filter, fields: 'id,length_minutes', results: 100 }),
        signal: AbortSignal.timeout(45000),
      });
      if (res.status === 429) { console.warn('    限流，等待 60s'); await sleep(60000); continue; }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      json = await res.json();
      break;
    } catch (err) {
      if (attempt === 4) throw err;
      console.warn(`    重试 ${attempt}/3：${err.message}`);
      await sleep(attempt * 3000);
    }
  }
  // 429 连续 4 次后 json 仍为 null：必须显式失败，否则下面解引用只会抛 TypeError。
  if (!json) throw new Error(`批次 ${i + 1}/${batches.length} 429 重试耗尽`);
  (json.results || []).forEach((c) => byVn.set(String(c.id), Number(c.length_minutes) || 0));
  if ((i + 1) % 10 === 0 || i === batches.length - 1) {
    console.log(`  批次 ${i + 1}/${batches.length}`);
  }
  if (i < batches.length - 1) await sleep(DELAY_MS);
}

let fillExtra = 0;
let fillRecent = 0;
let unknown = 0;
targets.forEach((t) => {
  const len = byVn.get(t.vx) || 0;
  if (!len) { unknown += 1; return; }
  if (t.group === 'extra') fillExtra += 1;
  else fillRecent += 1;
});
console.log(`可补：扩展库 ${fillExtra} 条、新作 ${fillRecent} 条（VNDB 未标注 ${unknown} 条）`);
if (!APPLY) {
  console.log('\n预演完成，未写数据。确认后运行：node scripts/enrich-lengths-extra.mjs --apply');
  process.exit(0);
}

const at = new Date().toISOString();
let wroteExtra = 0;
let wroteRecent = 0;
targets.forEach((t) => {
  const len = byVn.get(t.vx) || 0;
  if (!len) return;
  t.x.l = len;
  if (t.group === 'extra') wroteExtra += 1;
  else wroteRecent += 1;
});
if (wroteExtra) {
  // 实际写盘即刷新 generatedAt（页脚展示的数据时间），lengthFilled 只记本次写入量，避免跨代累加
  extra.meta = Object.assign({}, extra.meta, {
    generatedAt: at,
    lengthFilledAt: at,
    lengthFilled: wroteExtra,
  });
  await writeFileAtomic(EXTRA, '// 由 scripts/fetch-vndb-extra.mjs 生成，请勿手动修改\n' +
    'window.GL_VNDB_EXTRA = ' + JSON.stringify(extra) + ';\n', 'utf8');
}
if (wroteRecent) {
  recent.meta = Object.assign({}, recent.meta, {
    generatedAt: at,
    lengthFilledAt: at,
    lengthFilled: wroteRecent,
  });
  await writeFileAtomic(RECENT, '// 由 scripts/fetch-recent-index.mjs 生成，请勿手动修改\n' +
    'window.GL_RECENT = ' + JSON.stringify(recent) + ';\n', 'utf8');
}
console.log(`已写回：扩展库 ${wroteExtra} 条、新作 ${wroteRecent} 条`);