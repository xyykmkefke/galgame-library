// 别名归一：NFKC + 小写 + 去掉全部非字母数字（标点、空白、全半角差异一并抹平）。
//
// 这是「同一个名字的哪种写法」的统一口径：别名判重、别名卫生检查、页面搜索都按它对齐。
// 此前各脚本各写一份（check-data 里就有三份：主库 norm / 扩展 aliasNorm / 月幕 yNorm），
// 一份漏改就会出现「主库干净、扩展库脏」的分裂，v2.51.18–v2.51.20 三轮都在补这个。
export function norm(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}