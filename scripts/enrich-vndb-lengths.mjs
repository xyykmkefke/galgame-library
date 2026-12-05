// 给主库 VNDB 映射补游玩时长（vndb.map[id].l，单位分钟），用于时长筛选与「我的时长」统计。
// 只处理已匹配但 l 为空 / 0 的条目；默认 dry-run，加 --apply 写回 data/vndb.js。
//
// 用法：
//   node scripts/enrich-vndb-lengths.mjs
//   node scripts/enrich-vndb-lengths.mjs --apply
//   node scripts/enrich-vndb-lengths.mjs --refresh   # 同时刷新已有 l（VNDB 有修订时）

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { sleep, chunk, writeFileAtomic } from './util.mjs';
import { parseWindow } from './window-data.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const VNDB = path.join(ROOT, 'data', 'vndb.js');
const API = 'https://api.vndb.org/kana/vn';
const UA = 'galgame-library/2.0 (https://github.com/xyykmkefke/galgame-library)';
const APPLY = process.argv.includes('--apply');
const REFRESH = process.argv.includes('--refresh');
const BATCH = 50;
const DELAY_MS = 1600;


const raw = await readFile(VNDB, 'utf8');
const vndb = parseWindow(raw, 'GL_VNDB');

const targets = Object.keys(vndb.map).filter((id) => {
  const x = vndb.map[id];
  if (!x || !x.v) return false;
  return REFRESH || !x.l;
});
console.log(`已匹配 ${Object.keys(vndb.map).length} 条，待补时长 ${targets.length} 条`);
if (!targets.length) {
  console.log('没有需要补的条目');
  process.exit(0);
}

const byVn = new Map();
const batches = chunk(targets, BATCH);
for (let i = 0; i < batches.length; i += 1) {
  const ids = batches[i].map((id) => String(vndb.map[id].v));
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
      if (res.status === 429) {
        console.warn('    限流，等待 60s');
        await sleep(60000);
        continue;
      }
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
  if ((i + 1) % 5 === 0 || i === batches.length - 1) {
    console.log(`  批次 ${i + 1}/${batches.length}`);
  }
  if (i < batches.length - 1) await sleep(DELAY_MS);
}

let fillable = 0;
const samples = [];
targets.forEach((id) => {
  const vn = String(vndb.map[id].v);
  const len = byVn.get(vn) || 0;
  if (len > 0) {
    fillable += 1;
    if (samples.length < 10) samples.push(`${id}:${vndb.map[id].t || ''} → ${len} 分钟`);
  }
});
console.log(`可补时长 ${fillable} 条（VNDB 未标注 ${targets.length - fillable} 条）`);
samples.forEach((s) => console.log('  ' + s));
if (!APPLY) {
  console.log('\n预演完成，未写数据。确认后运行：node scripts/enrich-vndb-lengths.mjs --apply');
  process.exit(0);
}

let written = 0;
targets.forEach((id) => {
  const vn = String(vndb.map[id].v);
  const len = byVn.get(vn) || 0;
  if (len > 0 && vndb.map[id].l !== len) {
    vndb.map[id].l = len;
    written += 1;
  }
});
// 一条都没补上就不写盘：否则每次都会重写整份 vndb.js、只为记一个空的时间戳，
// 让「跑一遍补时长」看起来像数据更新（与 build-pinyin 的空写问题同源）。
if (!written) {
  console.log('\n无新增，未写数据');
  process.exit(0);
}
vndb.meta = Object.assign({}, vndb.meta, {
  lengthFilledAt: new Date().toISOString(),
  lengthFilled: (Number(vndb.meta.lengthFilled) || 0) + written,
});
await writeFileAtomic(VNDB, '// 由 scripts/fetch-vndb.mjs 生成，请勿手动修改\n' +
  'window.GL_VNDB = ' + JSON.stringify(vndb) + ';\n', 'utf8');
console.log(`\n已写回 ${VNDB}：补 ${written} 条时长`);
