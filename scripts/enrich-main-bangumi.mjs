// 主库字段补齐：按 Bangumi 详情 infobox 补 开发 / 剧本 / 原画 / 音乐 / 中文名。
// 只填空字段，不覆盖已有值；默认 dry-run，加 --apply 才写回 data/galgames.js。
//
// 用法：
//   node scripts/enrich-main-bangumi.mjs                    # 预演全部缺项
//   node scripts/enrich-main-bangumi.mjs --limit=50         # 只预演热度前 50 条
//   node scripts/enrich-main-bangumi.mjs --fields=dev,cn    # 只处理指定字段
//   node scripts/enrich-main-bangumi.mjs --apply            # 写回
//   node scripts/enrich-main-bangumi.mjs --refresh          # 忽略详情缓存重抓
//
// 缓存：data/build/bgm-details.json（按 Bangumi id 保存 name_cn 与 infobox 子集）

import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { norm } from './text-key.mjs';
import { sleep, writeFileAtomic } from './util.mjs';
import { parseWindow, parseMeta } from './window-data.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const MAIN = path.join(ROOT, 'data', 'galgames.js');
const CACHE = path.join(ROOT, 'data', 'build', 'bgm-details.json');
const API = 'https://bgmapi.anibt.net/v0/subjects/';
const UA = 'galgame-library/2.0 (https://github.com/xyykmkefke/galgame-library)';
const DELAY = 800;
const APPLY = process.argv.includes('--apply');
const REFRESH = process.argv.includes('--refresh');
const LIMIT = Number((process.argv.find((a) => a.startsWith('--limit=')) || '').slice(8)) || 0;
const CONCURRENCY = Math.max(1, Math.min(4, Number((process.argv.find((a) => a.startsWith('--concurrency=')) || '').slice(14)) || 2));
const FIELD_ARG = (process.argv.find((a) => a.startsWith('--fields=')) || '').slice(9);
const FIELDS = new Set((FIELD_ARG || 'dev,sc,ar,mu,cn').split(',').map((s) => s.trim()).filter(Boolean));
const ALLOWED = new Set(['dev', 'sc', 'ar', 'mu', 'cn']);
// --fields 拼错时 missing() 对未知字段恒为 true，会把全部可见条目当成目标并全量重抓。
for (const f of FIELDS) {
  if (!ALLOWED.has(f)) {
    console.error(`未知字段：${f}（可选 ${[...ALLOWED].join(', ')}）`);
    process.exit(2);
  }
}


function cleanDev(raw) {
  return String(raw || '').trim()
    .replace(/\s*(co\.,?\s*ltd\.?|co\.?\s*ltd\.?|inc\.?|llc|ltd\.?|corporation|corp\.?|gmbh|株式会社|有限会社|合同会社)\s*$/i, '')
    .trim()
    .replace(/^[·・,，、.\s]+|[·・,，、.\s]+$/g, '');
}

// infobox 的 value 可能是字符串，也可能是 [{v}] 数组
function textOf(value) {
  if (Array.isArray(value)) {
    return value.map((v) => String((v && v.v) || v || '').trim()).filter(Boolean).join('、');
  }
  return String(value || '').trim();
}

function namesOf(value) {
  const text = textOf(value);
  if (!text) return [];
  // 英文逗号可能是公司名的一部分（CAPCOM Co., Ltd.），只按 、 / ／ 拆；
  // 拆后仍含英文逗号的联合署名整体跳过，宁缺勿错（与 fill-main-devs 同口径）。
  const parts = text.split(/[、/／]/).map(cleanDev).filter(Boolean);
  const seen = new Set();
  const out = [];
  for (const p of parts) {
    if (/[,，]/.test(p)) continue;
    if (seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

// 别名最多保留 5 个，去掉与中文名 / 原名重复或过长的项
function cleanAliases(list, x) {
  // 归一函数统一在 scripts/text-key.mjs：NFKC + 去标点空白，与页面搜索、check-data 同一口径。
  // 否则「Link！Like！」与「Link!Like!」会被当成两条不同写法写进 al。
  const own = new Set([x.cn, x.n, x.py].map(norm).filter(Boolean));
  const out = [];
  (list || []).forEach((raw) => {
    const name = String(raw || '').trim();
    if (!name || name.length > 40) return;
    const key = norm(name);
    if (!key || own.has(key)) return;
    own.add(key);
    out.push(name);
  });
  return out.slice(0, 5);
}

function boxOf(detail) {
  const out = {};
  (detail.infobox || []).forEach((item) => {
    if (item && item.key) out[item.key] = item.value;
  });
  return out;
}

async function fetchDetail(id) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(API + id, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(30000),
      });
      if (res.status === 429) {
        console.warn('    限流，等待 10s');
        await sleep(10000);
        continue;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      const box = boxOf(json);
      return {
        ok: true,
        at: new Date().toISOString(),
        name_cn: String(json.name_cn || '').trim(),
        dev: namesOf(box['开发'] || box['开发商'] || box['ブランド']),
        sc: textOf(box['剧本']),
        ar: textOf(box['原画']),
        mu: textOf(box['音乐']),
        gt: textOf(box['游戏类型']),
        alias: Array.isArray(box['别名'])
          ? box['别名'].map((v) => String((v && v.v) || v || '').trim()).filter(Boolean)
          : String(box['别名'] || '').split(/[、,，/／]/).map((s) => s.trim()).filter(Boolean),
      };
    } catch (err) {
      if (attempt === 3) {
        return { ok: false, error: String(err.message || err), at: new Date().toISOString() };
      }
      console.warn(`    重试 ${attempt}/2：${err.message}`);
      await sleep(attempt * 2000);
    }
  }
  return { ok: false, error: '429 限流重试耗尽', at: new Date().toISOString() };
}

const raw = await readFile(MAIN, 'utf8');
const meta = parseMeta(raw);
const all = parseWindow(raw, 'GL_DATA');

const missing = (x, field) => {
  if (field === 'dev') return !x.dev || !x.dev.length;
  if (field === 'cn') return !x.cn || !String(x.cn).trim();
  return !x[field] || !String(x[field]).trim();
};

const visible = all.filter((x) => x.k !== 'off');
let targets = visible.filter((x) => [...FIELDS].some((f) => missing(x, f)));
targets.sort((a, b) => (b.h || 0) - (a.h || 0));
if (LIMIT > 0) targets = targets.slice(0, LIMIT);

let cache = {};
// 总是读旧缓存：--refresh 只强制重抓 targets，不应丢弃未参与本次运行的条目；
// 抓取失败时也不要覆盖已有的成功记录。只有「文件不存在」能当首次运行：
// 解析失败若也退化成空表，首批成功写盘就会把已有缓存整表覆盖、已补条目全部重抓。
try {
  cache = JSON.parse(await readFile(CACHE, 'utf8'));
} catch (err) {
  if (err.code !== 'ENOENT') throw new Error(`现有抓取缓存不可读（${CACHE}）：${err.message}`);
}
// 缓存目录必须早于第一批进度写盘存在（data/build 被 .gitignore，干净检出时没有）。
await mkdir(path.dirname(CACHE), { recursive: true });

console.log(`字段：${[...FIELDS].join(', ')}`);
console.log(`缺失目标：${targets.length} 条（缓存 ${Object.keys(cache).length} 条）`);

const stats = { dev: 0, sc: 0, ar: 0, mu: 0, cn: 0, alias: 0, aliasApplied: 0 };
const changes = [];
let fetched = 0;
let failed = 0;

// 上游 404 = 条目已删除 / 被隐藏，重试多少次都是 404。这类缓存不再每轮重抓
// （否则每次巡检都白等两次 800ms 退避、日志里永远挂着两行 404），只有 --refresh 才重试。
const isGone404 = (c) => !!c && c.ok === false && /HTTP 404/.test(String(c.error || ''));
const pending = targets.filter((x) => {
  const key = String(x.i);
  if (REFRESH) return true;
  const cached = cache[key];
  if (!cached) return true;
  if (cached.ok === false) return !isGone404(cached);
  return false;
});
const gone = targets.filter((x) => !REFRESH && isGone404(cache[String(x.i)]));
console.log(`需抓取：${pending.length} 条（并发 ${CONCURRENCY}，间隔 ${DELAY}ms）`);
if (gone.length) {
  console.log(`上游已删（404，跳过重试）：${gone.length} 条 ` +
    gone.slice(0, 5).map((x) => x.i + ':' + (x.cn || x.n)).join(' / ') +
    '（需重试加 --refresh）');
}

let cursor = 0;
async function worker() {
  while (cursor < pending.length) {
    const x = pending[cursor];
    cursor += 1;
    const key = String(x.i);
    const detail = await fetchDetail(key);
    // 失败不能覆盖已有的成功缓存
    if (detail.ok || !cache[key] || cache[key].ok !== true) cache[key] = detail;
    fetched += 1;
    if (!detail.ok) failed += 1;
    if (fetched % 25 === 0) {
      await writeFileAtomic(CACHE, JSON.stringify(cache), 'utf8');
      console.log(`  抓取 ${fetched}/${pending.length}，失败 ${failed}`);
    }
    await sleep(DELAY);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
await writeFileAtomic(CACHE, JSON.stringify(cache), 'utf8');

// 全部抓取失败时主库不会有任何可补项，但仍会走到下面的写盘并刷新 meta，看起来像成功。
if (pending.length && failed === pending.length) {
  throw new Error(`本次待抓 ${pending.length} 条全部失败（多为限流/网络），不写主库`);
}
if (failed > 0) process.exitCode = 1;

for (const x of targets) {
  const d = cache[String(x.i)];
  if (!d || !d.ok) continue;
  const patch = {};
  if (FIELDS.has('dev') && missing(x, 'dev') && d.dev && d.dev.length) {
    patch.dev = d.dev;
  }
  for (const field of ['sc', 'ar', 'mu']) {
    if (FIELDS.has(field) && missing(x, field) && d[field]) patch[field] = d[field];
  }
  if (FIELDS.has('cn') && missing(x, 'cn') && d.name_cn) patch.cn = d.name_cn;
  if (d.alias && d.alias.length) {
    stats.alias += 1;
    if (!x.al || !x.al.length) {
      // 本轮刚补的 cn 也要参与别名判重，否则「别名=刚补的中文名」会被同时写进 cn 和 al。
      const aliases = cleanAliases(d.alias, Object.assign({}, x, { cn: patch.cn || x.cn }));
      if (aliases.length) {
        patch.al = aliases;
        stats.aliasApplied += 1;
      }
    }
  }
  if (patch.dev) stats.dev += 1;
  if (patch.sc) stats.sc += 1;
  if (patch.ar) stats.ar += 1;
  if (patch.mu) stats.mu += 1;
  if (patch.cn) stats.cn += 1;
  if (Object.keys(patch).length) {
    changes.push({ id: x.i, name: x.cn || x.n, patch });
    if (APPLY) Object.assign(x, patch);
  }
}

console.log(`\n可补条目：${changes.length} 条（抓取 ${fetched}，失败 ${failed}）`);
console.log(`字段命中：开发 ${stats.dev} · 剧本 ${stats.sc} · 原画 ${stats.ar} · 音乐 ${stats.mu} · 中文名 ${stats.cn} · 有别名 ${stats.alias} / 可写别名 ${stats.aliasApplied}`);
console.log('\n抽样：');
changes.slice(0, 15).forEach((c) => {
  console.log(`  [${c.id}] ${c.name} -> ${JSON.stringify(c.patch).slice(0, 180)}`);
});

if (!APPLY) {
  console.log(`\n预演完成，未写数据。确认后运行：node scripts/enrich-main-bangumi.mjs --apply${LIMIT ? ` --limit=${LIMIT}` : ''}`);
  process.exit(0);
}
// 没有可补条目就不写盘：空跑会重写整份主库并把 meta 计数清零/刷新时间戳。
if (!changes.length) {
  console.log('\n无新增，未写数据');
  process.exit(0);
}

// 写回主库，只更新被补的条目与 meta 统计（累计，避免 --fields 子集运行把其它字段清掉）
const counts = changes.reduce((acc, c) => {
  Object.keys(c.patch).forEach((k) => { acc[k] = (acc[k] || 0) + 1; });
  return acc;
}, {});
const prevB = meta.bgmDetailFilled || {};
meta.bgmDetailFilled = {
  at: new Date().toISOString(),
  dev: (Number(prevB.dev) || 0) + (counts.dev || 0),
  sc: (Number(prevB.sc) || 0) + (counts.sc || 0),
  ar: (Number(prevB.ar) || 0) + (counts.ar || 0),
  mu: (Number(prevB.mu) || 0) + (counts.mu || 0),
  cn: (Number(prevB.cn) || 0) + (counts.cn || 0),
  al: (Number(prevB.al) || 0) + (counts.al || 0),
};

const content = '// 由 scripts/fetch-games.mjs 生成，请勿手动修改\n' +
  `window.GL_META = ${JSON.stringify(meta)};\n` +
  `window.GL_DATA = ${JSON.stringify(all)};\n`;
await writeFileAtomic(MAIN, content, 'utf8');
console.log(`\n已写回 ${MAIN}：${changes.length} 条`);
