// 构建脚本共用的小工具：延时与分批。
//
// `sleep` 此前在 18 个脚本里各写一行（两种等价写法），`chunk` 有 4 份逐字节相同的实现。
// 统一到这里；纯内部整理，不改变任何对外行为。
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
  if (force || !(prevCount > 0)) return false;
  if (nextCount >= prevCount * 0.9) return false;
  console.error(`拒写 ${label}：本次 ${nextCount}，现有 ${prevCount}（缩水 ≥10%）；确认覆盖加 --force。`);
  return true;
}
