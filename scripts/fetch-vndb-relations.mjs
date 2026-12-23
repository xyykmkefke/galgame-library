// 保存 VNDB 官方作品关系边表，供系列聚合、连通分量裁剪与关系校验复用。
// 只抓库内已有 VNDB id（主库映射 + 日系扩展），不新增作品、不改任何数据文件。
// 输出 data/build/vndb-relations.json（构建缓存，已在 .gitignore 中，不提交）。
//
// 用法：
//   node scripts/fetch-vndb-relations.mjs                 增量补齐全部未处理种子
//   node scripts/fetch-vndb-relations.mjs --limit=100     只处理前 100 个未处理种子（试跑）
//   node scripts/fetch-vndb-relations.mjs --refresh       清空缓存后全量重抓（写前自动备份为 .bak）
//   node scripts/fetch-vndb-relations.mjs --delay=2000    调整批次间隔（默认 1600ms）
//
// VNDB 匿名限流约 200 次 / 5 分钟；每批 50 个 id，命中 429 时等待 60s 后重试。

import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { parseWindow } from './window-data.mjs';
import { sleep, chunk, writeFileAtomic } from './util.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_FILE = path.join(ROOT, 'data', 'build', 'vndb-relations.json');
const API = 'https://api.vndb.org/kana/vn';
const UA = 'galgame-library/2.0 (https://github.com/xyykmkefke/galgame-library)';
const BATCH_SIZE = 50;
const REQUEST_TIMEOUT_MS = 60000;

const args = process.argv.slice(2);
const REFRESH = args.includes('--refresh');
// 未知参数直接报错：此前 --limit 拼错 / --limit=abc 会被 Number(...)||0 归零，
// 静默变成「全量抓取并写盘」；--dry-run 之类也会被忽略后照常写。
const KNOWN_ARGS = new Set(['--refresh']);
args.forEach((a) => {
  if (!a.startsWith('--')) return;
  const name = a.split('=')[0];
  if (!KNOWN_ARGS.has(name) && name !== '--limit' && name !== '--delay') {
    console.error('未知参数：' + name);
    process.exit(2);
  }
});
function positiveIntArg(name, fallback) {
  const raw = (args.find((a) => a.startsWith(`--${name}=`)) || '').slice(name.length + 3);
  if (!raw) return fallback;
  if (!/^\d+$/.test(raw) || Number(raw) <= 0) {
    console.error(`--${name} 需要正整数，收到：${raw}`);
    process.exit(2);
  }
  return Number(raw);
}
const LIMIT = positiveIntArg('limit', 0);
const DELAY_MS = positiveIntArg('delay', 1600);

// 与 fetch-vndb-extra.mjs 保持一致：只保留官方作品关系，跳过 char（共用角色）与 fan（同人）
const RELATION_TYPES = new Set(['seq', 'preq', 'set', 'alt', 'side', 'par', 'ser', 'sub', 'orig']);


// 收集库内全部 VNDB id：主库匹配映射 + 日系扩展。
// 两个来源都是必备数据：读取/解析失败必须抛错，不能当成「该来源没有 id」继续写缓存
// （否则主库边整批缺失，prune 的 seeds/processed 完整性门禁看不出来）。
async function collectIds() {
  const ids = new Set();
  const vndb = parseWindow(await readFile(path.join(ROOT, 'data', 'vndb.js'), 'utf8'), 'GL_VNDB');
  Object.values(vndb.map || {}).forEach((x) => {
    if (x && x.v) ids.add(String(x.v));
  });
  const extra = parseWindow(await readFile(path.join(ROOT, 'data', 'vndb-extra.js'), 'utf8'), 'GL_VNDB_EXTRA');
  (extra.list || []).forEach((x) => {
    if (x && x.vx) ids.add(String(x.vx));
  });
  return ids;
}

async function loadCache() {
  if (REFRESH) return { edges: {}, processed: [] };
  let raw;
  try {
    raw = await readFile(OUT_FILE, 'utf8');
  } catch (err) {
    // 只有文件不存在能当首跑；读坏/无权限继续会以空缓存起步，随后每批 save 覆盖原文件。
    if (err.code === 'ENOENT') return { edges: {}, processed: [] };
    throw new Error(`关系缓存不可读（${OUT_FILE}）：${err.message}`);
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    throw new Error(`关系缓存不是合法 JSON（${OUT_FILE}）：${err.message}`);
  }
  // 结构必须严格：数组也算 object，放进 edges 会让 entries/for…of 得到数字下标键。
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      !data.edges || typeof data.edges !== 'object' || Array.isArray(data.edges)) {
    throw new Error(`关系缓存结构不正确（${OUT_FILE}）：edges 必须是对象`);
  }
  if (!Array.isArray(data.processed)) {
    throw new Error(`关系缓存结构不正确（${OUT_FILE}）：processed 必须是数组`);
  }
  return { edges: data.edges, processed: data.processed };
}

// 一批 id 查 relations；返回 id -> [[目标 id, 关系类型], ...]
async function queryRelations(ids) {
  const filter = ids.length === 1 ? ['id', '=', ids[0]] : ['or'].concat(ids.map((id) => ['id', '=', id]));
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
        body: JSON.stringify({
          filters: filter,
          fields: 'id,relations{id,relation}',
          results: 100,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (res.status === 429) {
        // 最后一次不再白等 60s；保留 429 状态而非通用「请求失败」
        if (attempt === 3) throw new Error('HTTP 429（重试耗尽）');
        console.warn('    限流，等待 60s');
        await sleep(60000);
        continue;
      }
      // 4xx 是确定性错误（非法 id 等），重试只会卡住整批；标记 fatal 让 catch 直接抛出
      if (res.status >= 400 && res.status < 500) {
        const fatal = new Error('HTTP ' + res.status + '（不重试）');
        fatal.fatal = true;
        throw fatal;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (err) {
      if (err.fatal || attempt === 3) throw err;
      console.warn(`    重试 ${attempt}/2：${err.message}`);
      await sleep(attempt * 3000);
    }
  }
  throw new Error('请求失败');
}

let backupDone = false;
// --refresh 与增量重抓每批都会覆盖唯一缓存；写前把旧缓存备份一次，
// 中途失败时可从 .bak 恢复（与 build-series.mjs 的 processed===seeds 门禁配合）。
async function backupCacheOnce() {
  if (backupDone) return;
  backupDone = true;
  let raw;
  try {
    raw = await readFile(OUT_FILE);
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error(`关系缓存备份失败（${OUT_FILE}）：${err.message}`);
    return;
  }
  await writeFileAtomic(`${OUT_FILE}.bak`, raw);
  console.log(`  已备份旧关系缓存：${OUT_FILE}.bak`);
}

async function save(ids, edges, processed) {
  await backupCacheOnce();
  await mkdir(path.dirname(OUT_FILE), { recursive: true });
  // processed / edges 收敛到当前库内 id：库缩减或重匹配后残留的旧 id 会让
  // processed.size 不再等于「已处理的当前种子」，prune 的完整性门禁会误通过。
  const keptProcessed = [...processed].filter((id) => ids.has(id));
  const keptEdges = {};
  Object.entries(edges).forEach(([from, list]) => {
    if (!ids.has(from)) return;
    const arr = list.filter(([to]) => ids.has(to));
    if (arr.length) keptEdges[from] = arr;
  });
  const payload = {
    generatedAt: new Date().toISOString(),
    source: 'vndb',
    relationTypes: [...RELATION_TYPES].sort(),
    seeds: ids.size,
    processed: keptProcessed.sort(),
    edgeSeeds: Object.keys(keptEdges).length,
    edgeCount: Object.values(keptEdges).reduce((n, list) => n + list.length, 0),
    edges: keptEdges,
  };
  await writeFileAtomic(OUT_FILE, JSON.stringify(payload), 'utf8');
}

// 只统计库内 id 的连通分量：边两端都在库内才计入
function analyzeComponents(ids, edges) {
  const parent = new Map();
  const find = (x) => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root);
    while (parent.get(x) !== root) {
      const next = parent.get(x);
      parent.set(x, root);
      x = next;
    }
    return root;
  };
  const add = (x) => {
    if (!parent.has(x)) parent.set(x, x);
  };
  ids.forEach(add);
  Object.entries(edges).forEach(([from, list]) => {
    if (!ids.has(from)) return;
    (list || []).forEach(([to]) => {
      if (!ids.has(to)) return;
      add(to);
      const ra = find(from);
      const rb = find(to);
      if (ra !== rb) parent.set(ra, rb);
    });
  });
  const sizes = new Map();
  ids.forEach((id) => {
    const root = find(id);
    sizes.set(root, (sizes.get(root) || 0) + 1);
  });
  const groups = [...sizes.values()].sort((a, b) => b - a);
  const linked = groups.filter((n) => n > 1);
  return {
    libraryIds: ids.size,
    touchedIds: [...parent.keys()].filter((id) => ids.has(id) && sizes.get(find(id)) > 1).length,
    groups: groups.length,
    groupsWithMultiple: linked.length,
    largest: groups[0] || 0,
    top: linked.slice(0, 10),
  };
}

async function main() {
  const ids = await collectIds();
  if (!ids.size) throw new Error('未从 data/vndb.js 或 data/vndb-extra.js 读到 VNDB id');

  const cache = await loadCache();
  const edges = cache.edges;
  // 只保留仍在库内的 processed，旧 id 不能算「已处理」
  const processed = new Set(cache.processed.filter((id) => ids.has(id)));
  let pending = [...ids].filter((id) => !processed.has(id)).sort();
  if (LIMIT > 0) pending = pending.slice(0, LIMIT);

  console.log(`库内 VNDB id：${ids.size}；已处理：${processed.size}；本轮待抓：${pending.length}`);
  if (!pending.length) {
    // 空跑不写盘：只刷新 generatedAt 会制造无意义 diff，也掩盖真正的中断。
    const stats = analyzeComponents(ids, edges);
    console.log(`没有待处理种子，复用现有缓存（${stats.groupsWithMultiple} 组多作品关系）`);
    console.log(`输出：${OUT_FILE}`);
    return;
  }

  const batches = chunk(pending, BATCH_SIZE);
  for (let i = 0; i < batches.length; i += 1) {
    const batch = batches[i];
    const json = await queryRelations(batch);
    const returned = new Set();
    (json.results || []).forEach((c) => {
      const from = String(c.id || '');
      if (!from) return;
      returned.add(from);
      const seen = new Set();
      const list = [];
      (c.relations || []).forEach((r) => {
        const rel = String((r && r.relation) || '');
        const to = String((r && r.id) || '');
        if (!RELATION_TYPES.has(rel) || !to || to === from) return;
        const key = to + '|' + rel;
        if (seen.has(key)) return;
        seen.add(key);
        list.push([to, rel]);
      });
      if (list.length) edges[from] = list;
      else delete edges[from];
    });
    // 请求成功但未返回的 id 也标记已处理，避免反复重试已下架条目
    batch.forEach((id) => processed.add(id));
    if (returned.size !== batch.length) {
      console.log(`    本批 ${batch.length} 个 id，VNDB 返回 ${returned.size} 个`);
    }

    // 每批都落盘：原子写成本可忽略，但失败/--limit 短跑时最多丢掉当前这一批
    await save(ids, edges, processed);
    if ((i + 1) % 10 === 0 || i === batches.length - 1) {
      console.log(`  批次 ${i + 1}/${batches.length}，已处理 ${processed.size}，边种子 ${Object.keys(edges).length}`);
    }
    if (i < batches.length - 1) await sleep(DELAY_MS);
  }

  const stats = analyzeComponents(ids, edges);
  const edgeCount = Object.values(edges).reduce((n, list) => n + list.length, 0);
  console.log(`完成：${processed.size}/${ids.size} 个种子，${Object.keys(edges).length} 个有边，共 ${edgeCount} 条边`);
  console.log(`库内连通分量：${stats.groups} 组，其中多部作品 ${stats.groupsWithMultiple} 组，最大 ${stats.largest} 部`);
  console.log(`最大几组：${stats.top.join(' / ')}`);
  console.log(`输出：${OUT_FILE}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
