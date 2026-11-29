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