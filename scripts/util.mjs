// 构建脚本共用的小工具：延时与分批。
//
// `sleep` 此前在 18 个脚本里各写一行（两种等价写法），`chunk` 有 4 份逐字节相同的实现。
// 统一到这里；纯内部整理，不改变任何对外行为。
import { writeFile, rename } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
// 抓取类脚本的统一写盘保护：条数比现有少 ≥10% 时拒写（返回 true），除非 force。
// 与 fetch-recent-index（78dd8f2）、fetch-bgm-related（§142）同口径：
// 上游分页被截断 / 部分种子 / 配额限流都可能让重建结果悄悄变小，而写完即覆盖。
export function shrinkBlocked(label, prevCount, nextCount, force = false) {
  if (force || !Number.isFinite(prevCount) || prevCount <= 0) return false;
  // 严格大于 90% 才放行：恰好缩水 10%（100→90）也按注释「少 ≥10%」拒写。
  if (nextCount > prevCount * 0.9) return false;
  console.error(`拒写 ${label}：本次 ${nextCount}，现有 ${prevCount}（缩水 ≥10%）；确认覆盖加 --force。`);
  return true;
}

// 原子写盘：先写同目录临时文件再 rename。构建脚本直接 writeFile 时，
// Ctrl+C / OOM / 断电会留下截断的 data/*.js，而下次运行把「读不出来」当成首次生成，
// prevCount=0 会让缩水保护失效。同目录 rename 在 POSIX 与 Windows 上都是替换语义。
export async function writeFileAtomic(file, content, encoding = 'utf8') {
  // 临时名必须唯一：同进程并发写同一文件（如 rematch --concurrency=2 的进度写盘）
  // 只用 pid 会让两个调用共用 tmp，互相覆盖或 rename ENOENT。
  const tmp = `${file}.tmp-${process.pid}-${randomUUID()}`;
  await writeFile(tmp, content, encoding);
  await rename(tmp, file);
}
