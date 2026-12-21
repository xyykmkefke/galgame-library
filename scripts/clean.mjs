// 清理 .loop 下的浏览器 profile / 审计 profile / 截图缓存，保留日志、报告与源码类文件。
//
// 只动 .loop/tmp 与 .loop/qa，绝不触碰仓库其它目录、其它文件或 .git。
// 每次 verify / contrast-audit 都会在 .loop/tmp 建独立 profile 目录（带 pid+时间戳），
// 正常会自删；被 Ctrl-C / taskkill 掐断时就会残留，累积到 GB 级并污染静态审计口径
// （grep/find 会扫到 Edge 扩展缓存文件）。这里按「目录命名特征」精确清掉它们。
//
// 用法：node scripts/clean.mjs   （等价 npm run clean）

import { readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const LOOP = path.join(ROOT, '.loop');

// 只清理这两个子目录；.loop 根下的日志/报告（contrast-report.md、verify-out.txt 等）原样保留。
const TARGET_DIRS = [path.join(LOOP, 'tmp'), path.join(LOOP, 'qa')];

// 需要清理的「目录」命名特征：Edge verify profile、contrast 审计 profile、旧 qa 截图 profile 等。
const CACHE_DIR = /(?:-verify-profile-|^contrast-|^shot-profile-|^qa-|-profile-|^chrome-|^edge-)/i;
// .loop/qa 下的旧截图缓存（图片文件）。
const OLD_SHOT = /\.(?:png|jpe?g|webp)$/i;

async function dirSize(p) {
  let total = 0;
  let entries;
  try { entries = await readdir(p, { withFileTypes: true }); }
  catch { return 0; }
  for (const e of entries) {
    const full = path.join(p, e.name);
    if (e.isDirectory()) total += await dirSize(full);
    else { try { total += (await stat(full)).size; } catch {} }
  }
  return total;
}

function human(bytes) {
  const u = ['B', 'KB', 'MB', 'GB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i += 1; }
  return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)}${u[i]}`;
}

async function main() {
  const before = await dirSize(LOOP);
  console.log(`.loop 清理前：${human(before)}（${before} B）`);

  const removed = [];
  let freed = 0;

  for (const dir of TARGET_DIRS) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); }
    catch { continue; } // 目录不存在，跳过
    const isQa = path.basename(dir) === 'qa';
    for (const e of entries) {
      const full = path.join(dir, e.name);
      const shouldRemove =
        (e.isDirectory() && CACHE_DIR.test(e.name)) ||
        (isQa && e.isFile() && OLD_SHOT.test(e.name));
      if (!shouldRemove) continue;
      const size = await dirSize(full);
      await rm(full, { recursive: true, force: true });
      freed += size;
      removed.push({ rel: path.relative(ROOT, full), size, dir: e.isDirectory() });
    }
  }

  if (!removed.length) {
    console.log('没有需要清理的 profile / 截图缓存，.loop 已是干净的。');
  } else {
    const dirCount = removed.filter((r) => r.dir).length;
    const fileCount = removed.length - dirCount;
    console.log(`已删除 ${dirCount} 个缓存目录 / ${fileCount} 个旧截图文件，释放 ${human(freed)}：`);
    removed
      .sort((a, b) => b.size - a.size)
      .forEach((r) => console.log(`  - ${r.rel}  (${human(r.size)})`));
  }

  const after = await dirSize(LOOP);
  console.log(`.loop 清理后：${human(after)}（${after} B）`);
}

main().catch((err) => {
  console.error('清理失败：' + (err && err.message ? err.message : err));
  process.exitCode = 1;
});
