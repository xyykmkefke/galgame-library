// 构建脚本共用的小工具：延时与分批。
//
// `sleep` 此前在 18 个脚本里各写一行（两种等价写法），`chunk` 有 4 份逐字节相同的实现。
// 统一到这里；纯内部整理，不改变任何对外行为。
import { writeFileAtomic } from './lib/data-kit.mjs';

// writeFileAtomic 从 ./lib/data-kit.mjs 重导出（五仓单一真源，含失败清理）；
// 所有 import { writeFileAtomic } from './util.mjs' 的脚本无需改动。
export { writeFileAtomic };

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

// 原子写盘语义见 ./lib/data-kit.mjs 的 writeFileAtomic：
// 同目录临时文件 + rename，临时名带 pid+UUID，失败时清理；避免截断产物与缩水保护失效。
