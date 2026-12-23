# Galgame 库 · 游玩记录

本地优先的 Galgame 浏览与游玩记录 PWA。内置 Bangumi「galgame」「视觉小说」「百合」「BL」「拔作」等日系 galgame 标签条目，并用 VNDB 补充评分、时长、制作人员与 5737 部日系扩展作品（含关系与开发商补全），用 Bangumi 关联条目补同系列 galgame，用月幕 Galgame 补充中文标题与外链，无账号、无后端。**已移除全部乙女向作品。**

状态：**v2.56.0**

## 功能

- **全库浏览**：9077 部日系作品（1968 部 Bangumi 主库 + 20 部 Bangumi 关联 + 5737 部 VNDB 日系扩展 + 1352 部 2025 年起新作；不含乙女向），按年份、平台、开发商、题材、游玩时长筛选，评分 / 热度 / 发售日 / 名称排序
- **搜索**：多关键词交集、`-词` 排除、拼音首字母、跨源别名（VNDB 英文 / 罗马字标题、月幕原名 / 中文名 / 详情别名）、开发商 / 平台命中、标题高亮、搜索历史；严格无结果时自动忽略空格、标点与全半角差异再搜一次；支持 `开发商:Key`、`平台:Switch`、`年份:2015`、`题材:恋爱`、`评分:>=8` 限定（评分支持 `>=` / `<=` / `>` / `<`，省略运算符按 `>=`），前缀 `-` 表示排除；**直接粘贴带标点的标题也能命中**（`Love, Elections, & Chocolate`、`ATRI -My Dear Moments-` 这类整串可原样搜到，孤立逗号 / `&` / `-` 不再被当成必中关键词）
- **别名等价（任一种写法都能搜到同一批条目）**：开发商与平台用并查集维护别名闭包（开发商 456 组、平台 51 组，合计 1600 个写法），组内写法两两互通，`戯画` 与 `GIGA`、`プレイステーション2` 与 `PS2` 命中同一集合；含假名社名额外补罗马字与官方英文名（`けばぶ` → `kebabu`），纯假名社名已 100% 覆盖，纯中文社名补拼音全拼与首字母（`白露社` → `bailushe` / `bls`）；题材认中文标签、内部 id 与同义词（`sf` / `cyberpunk` / `yuri`）；开发商 / 平台名支持词首前缀，输入 `atel` / `dies` 边打边出结果，标题仍按词边界严格匹配（`kid` 不会命中 `kidnapped`）
- **我的游玩**：想玩 / 在玩 / 已通关 / 弃坑（仅四种状态）
- **题材补齐**：主库题材覆盖率 73.3%（1442/1968），VNDB 标签 + Bangumi 原始标签离线映射；扩展题材 93.2%
- **主库字段补齐**：从 Bangumi 详情补别名/中文名，从 VNDB staff 补剧本/原画/音乐，从月幕补开发商；主库开发商 81.6% → 86.4%，剧本 55.4% → 65.0%，原画 44.3% → 55.8%，音乐 38.1% → 53.7%
- **主库别名**：878 条作品带 Bangumi 别名（共 1475 条），参与搜索与详情展示
- **扩展库别名**：扩展库 5379 条、新作 1299 条也补了别名（合计 8588 个写法，92% 为纯拉丁），此前这两块库的 `al` 是 0 条——同一部作品在主库能搜英文名、在扩展库却搜不到。数据来自本地 VNDB 标题索引（68466 条）离线生成，只取 ja / zh 的拉丁转写与官方英文名，排除 ru / ko / uk 等音译噪声
- **非 gal 标记**：205 条主库误收（逆转裁判、FF、GTA 等）加 `k="off"`，默认隐藏；设置里可切换显示，收藏、详情与旧链接保留
- **视图**：网格 / 列表 / 看板；按发售年份、加入年份、状态、系列分组
- **详情**：平台、开发、发行、剧本、原画、音乐、游戏类型、题材、相似推荐（制作人员字段词典化存储，扩展库 5737 条的剧本/原画/音乐由 staffDict 还原，数据体积降 188KB）；平台、开发商、剧本 / 原画 / 音乐 / 发行逐项可点，点制作人员即筛出该人员参与的全部作品；同系列作品优先按 VNDB 官方关系（ser / seq / preq）聚合，标题前缀兜底；详情显示「系列 · N 部」并一键筛选整个系列；Bangumi / VNDB / 月幕三外链
- **系列一览**：更多菜单汇总 621 个系列 / 1776 部作品，支持按名称搜索与「只看我收藏的系列」，点击任一即筛选该系列；已收藏的系列会显示「我的 N · 通关 M」，并额外给出「我收藏的系列」卡；Esc 关闭
- **开发商一览**：汇总 2787 个开发商与覆盖作品数，默认列出 2 部及以上（1102 个）；456 组日文/英文/大小写别名已归一（原名保留供搜索），面板内可按名称搜索、可切换显示仅 1 部的开发商，点击任一即筛选该开发商全部作品
- **制作人员一览**：按剧本 / 原画 / 音乐 / 发行四个维度汇总人员与作品数，默认列出 2 部及以上，面板内可按名称搜索与切换维度，点击任一即筛选该人员参与的全部作品
- **题材一览**：汇总全部 19 个题材的作品数与覆盖作品，按作品数排序，行内显示「我的 N · 通关 M」，点击任一题材即筛选其全部作品
- **平台一览**：汇总 94 个平台（覆盖 8868 部、3131 部多平台），按作品数排序并显示「我的 N · 通关 M」，点击任一平台即筛选该平台作品
- **我的足迹**：按加入月份分组列出全部收藏，显示状态与日期，顶部汇总收藏总数 / 已通关 / 本月新增，点击任意条目直接打开详情
- **同系列切换**：详情页列出同系列其他作品（按发售日升序，最多 12 部，含日期 / 评分 / 我的状态），点击即切换详情，无需返回列表；自动标记「下一部」
- **新作 2025+**：独立收录 2025 年起发售的全部日系作品（不设票数门槛，含尚无评分的新作），一键筛出「新作」并可与题材 / 平台等条件叠加；只到年份精度的发售日显示为「2028 年」，不臆造具体日期
- **渐进加载**：首屏先渲染 1968 条主库，2.0MB VNDB 扩展库与 310KB 新作索引在首屏后空闲加载并合并；大脚本预加载，SW 安装复用 HTTP 缓存，避免首访重复下载
- **继续系列**：我的游玩顶部按「在玩 > 想玩 > 未收藏」给出最多 3 个继续系列与下一部，点击直接打开详情
- **系列进度**：系列一览显示「我的 N · 通关 M · 未玩 K」，支持「只看有未玩的」筛选
- **数据统计**：字段覆盖率、年份按十年分布、平台 / 开发商 / 题材 Top，分布条可点击直接跳筛选；最近浏览；一键复制摘要；新增「我的时长（估算）」按 VNDB 时长汇总收藏总时长、已通关与想玩 + 在玩时长，仅统计已匹配条目
- **时长筛选**：按 VNDB 时长分短篇 ≤10h / 中篇 10–30h / 长篇 >30h 三档，可与题材、平台等条件叠加；未匹配 VNDB 或 VNDB 未标注时长的条目不落入任何档位（扩展库 3962 条、新作 277 条已带时长）
- **发现**：摇一部（`R`，只在当前筛选结果内抽取）
- **数据**：JSON / CSV / Markdown 导出，JSON 导入合并
- **云同步**：GitHub Gist 双向合并（可选，Token 仅存本机），删除墓碑、失败退避
- **PWA**：安装引导（Chrome / Edge 原生提示，iOS 给出添加到主屏幕步骤）、离线缓存、新版本刷新提示
- **无障碍**：键盘导航、焦点陷阱、状态播报、44px 触控目标

## 数据

- 主源：Bangumi（bgm.tv），`type=4` 游戏，`tag=galgame` / `视觉小说` / `百合` / `BL` / `拔作` 按 ID 合并去重；不收 ADV（混入大量非 gal 的冒险 / 解谜游戏），不收乙女向，也不收标为欧美的作品
- 扩展源：VNDB 公共 Kana API，只收原始语言为日文（`olang=ja`）、评分 ≥ 60 的作品：热度前 3000 条 + 热度补页 801 条 + 关系补全 452 条 + 1325 个 producer 的开发商补全 3626 条，合计 7879 条；再按 `h<20 且 2015 年前` 裁剪 1850 条低热度老作，保留 **6029 条**；再按 `data/blocklist.json` 过滤 57 条确认的非 gal 条目（逆转裁判、雷顿教授、格斗 / 音游、逃脱解谜等）得到 5972 条，最后移除 230 条乙女向，最终 **5737 条**（另删除 5 条与主库 VNDB 映射重复的条目）。扩展条目额外补 `length_minutes`、`staff`（剧本 / 原画 / 音乐）与题材；题材先用 VNDB 标签（新增「拔作 / Nukige」分类），标签缺失时用标题关键词兜底，覆盖率 93.2%
- 新作源：VNDB Kana API，`olang=ja` 且 `released >= 2025-01-01`，**不设票数门槛**（新作票数天然低，设门槛就回到老问题）；抓取 2156 条，跳过已在主库 / 扩展库的 244 条，按题材剔除乙女向，最终 **1398 条**；只存精简字段（无 staff / 时长），并同样用 VNDB 标签 + 标题兜底映射题材（覆盖率 32.0%，冷启动客观限制）
- 关联源：Bangumi 关联条目（`/v0/subjects/{id}/subjects`），遍历全部 1968 个主库种子；按游戏类型与恋爱 / BL 标签严格过滤掉 RPG / ACT / 手游 / 开放世界换装与乙女向，最终保留 20 部真正日系 galgame
- 补充源：VNDB 公共 Kana API，按标题归一 + 年份容差保守匹配，只保留高置信结果；当前匹配 1263 条（A5 别名重试 375 条 + 离线标题索引 92 条 + 人工复核 12 条，并剔除 1 条错配）；其中 1019 条带 VNDB 时长，时长筛选与「我的时长」据此计算
- 补充源：月幕 Galgame 开放 API，同样按标题归一 + 年份容差严格匹配；当前匹配 1082 条（别名反查 +159、全量索引 +7），其中 649 条有详情别名
- 规模：9123 条（主库 1968 含 205 条非 gal 标记 + Bangumi 关联 20 + VNDB 扩展 5737 + 新作索引 1398；默认可见 8918 条；1983-10-31 ~ 2028）
- 覆盖（不含新作索引，新作评分受票数限制天然偏低）：日期 99.3%、评分 99.2%、封面 100%、平台 98.7%、开发商 96.5%、题材 88.0%；含新作索引的全库口径：日期 99.4%、评分 86.8%、封面 99.6%、平台 97.4%、开发商 96.5%、题材 79.8%
- 文件：`data/galgames.js`（主库）、`data/vndb.js`（第二数据源）、`data/ymgal.js`（第三数据源）、`data/vndb-extra.js`（VNDB 扩展）、`data/bgm-extra.js`（Bangumi 关联）、`data/recent-extra.js`（2025+ 新作索引）、`data/series.js`（系列映射，构建物）、`data/dev-alias.js`（开发商别名）

抓取按发售年份分桶（镜像 offset 上限 1000），再用 heat / rank / score 三个排序各取前 1000 条兜底：

```bash
npm run fetch-data          # 增量，已有分桶缓存直接复用
node scripts/fetch-games.mjs --refresh   # 清空缓存重抓
node scripts/fetch-games.mjs --tags=galgame,视觉小说,百合   # 指定标签（乙女向会被过滤）
npm run fetch-vndb          # 补充 VNDB（默认热度前 350 条，增量）
npm run fetch-vndb-extra    # 抓取 VNDB 日系扩展（默认 3000 条 + 关系 + 开发商，整包重抓）
node scripts/fetch-vndb-extra.mjs --limit=6000 --popularity-only   # 只补热度页，保留现有关系 / 开发商条目
npm run fetch-recent-index                       # 预演 2025+ 新作索引（不写文件）
npm run fetch-recent-index -- --apply             # 写入（比现有少 10% 会拒绝，确认上游下架才加 --force）
npm run build-pinyin                              # 重建后第 1 步：补 py（check-data 有三块库的绝对数量底线）
npm run fill-extra-aliases -- --apply             # 重建后第 2 步：补 al（check-data 有 85% 底线）
npm run enrich-lengths-extra -- --apply           # 重建后第 3 步：补 l（check-data 有覆盖率底线）
node scripts/fetch-recent-index.mjs --from=2024-01-01 --apply  # 改起始日期
npm run fetch-vndb-relations # 保存库内 VNDB 官方关系边表（构建缓存，供裁剪与系列聚合复用）
npm run fetch-vndb-titles     # 抓 VNDB 全量标题索引（68k 部，构建缓存，可增量续抓）
npm run match-vndb-offline   # 用标题索引离线给未匹配条目找 VNDB（dry-run，写探测缓存）
npm run prune-vndb-extra-dups -- --apply  # 删除与主库映射重复的扩展条目
npm run build-series        # 用强关系生成 data/series.js（标题前缀兜底）
# 整份重写的抓取脚本（fetch-games / fetch-vndb-extra / fetch-ymgal / fetch-bgm-related / fetch-recent-index）都带缩水保护：
# 结果条数比现有少 ≥10% 会拒写并提示，确认上游下架等真实变化后加 --force 越过。
npm run fetch-bgm-related   # 从主库关联条目补同系列 galgame（排除乙女向；默认 500 种子，全量需 -- --scan 后 -- --from-scan；种子变少或条数缩水 ≥10% 会拒写，--force 越过）
npm run enrich-vndb-lengths # 给已匹配主库补 VNDB 时长（length_minutes，供时长筛选）
npm run enrich-vndb-tags    # 只重抓缺失题材的扩展条目标签，补 tg
npm run scan-bgm-related      # 关联候选全量分流报告（不写库）
npm run build-bgm-related     # 用扫描缓存重建 bgm-extra.js
npm run enrich-main-bangumi # 用 Bangumi 详情补主库 开发/剧本/原画/音乐/中文名/别名（dry-run）
npm run enrich-main-staff   # 用 VNDB staff 补主库缺失制作人员（dry-run）
npm run enrich-main-genres-keywords # 用 Bangumi 原始标签离线补主库题材（dry-run）
npm run rematch-main-vndb -- --limit=100 # A5：用别名重试未匹配 VNDB（dry-run，写探测缓存）
npm run apply-vndb-rematch # 预演把 A5 命中合并回 vndb.js
npm run prune-vndb-extra -- --policy=conservative          # 预演裁剪低热度老作（不写文件）
npm run prune-vndb-extra -- --policy=balanced --apply      # 执行裁剪，为后续更新释放约 497KB
npm run apply-blocklist                                    # 预演按 data/blocklist.json 过滤非 gal 扩展条目
npm run apply-blocklist -- --apply                         # 执行过滤（抓取脚本也会读取同一黑名单）
npm run mark-non-gal                                       # 预演给主库 36 条非 gal 加 k="off"
npm run mark-non-gal -- --apply                            # 执行标记；--unmark 撤销
npm run remove-otome                                       # 预演删除全部乙女向
npm run remove-otome -- --apply                            # 执行删除（全来源）
npm run fetch-ymgal         # 补充月幕（默认热度前 700 条，增量）
npm run match-ymgal-aliases # 用 VNDB 日文名 / Bangumi 别名反查月幕（dry-run 探针）
npm run apply-ymgal-aliases -- --apply  # 把反查命中合并进 ymgal.js
npm run fetch-ymgal-index   # 抓月幕全量索引（31,693 部，20 条/页，构建缓存）
npm run match-ymgal-index   # 用月幕索引离线匹配未匹配条目（写探测缓存）
npm run check-data
```

平台在构建期归一：Windows 各版本 / Win 98 → `PC`，PlayStation 各代 → `PS` 系，安卓 → `Android`，浏览器 / 在线网页 → `Web`，并过滤版本号等碎片。开发商名去掉「株式会社」「Co., Ltd.」等后缀。桶缓存保留原始平台串与标签，调整映射后可离线重算。

VNDB 匿名限流约 200 次 / 5 分钟，脚本固定 1.6s 间隔并对 429 退避；匹配结果落 `data/build/vndb-map.json`，重复运行只补未匹配条目。

扩展库脚本按热度降序分页拉取（每页 100 条、间隔 1s），60 页取到前 6000 条候选；再按 50 个 id 一批遍历 4033 个种子的 `relations`（只跟随 seq / preq / set / alt / side 等官方关系，跳过 char / fan），补字段完整的相关作品 452 条；最后从现有作品反查 1325 个 producer，按 20 个一批拉其全部 VN（每批最多 3 页），补 3626 条。题材映射集中到 `scripts/vndb-genre-map.mjs`，标签阈值降到 0.5 并新增「拔作」；对缺失题材的条目用 `enrich-vndb-tags.mjs` 分批重抓标签，仍无标签时用标题关键词兜底，把扩展题材覆盖从 43.7% 提升到 93.2%。标题 / 别名归一后与主库和月幕去重，输出独立文件，不写主库。Bangumi 关联脚本遍历 1968 个主库种子，过滤非 gal 类型后保留 20 条，写入 `data/bgm-extra.js`。

月幕使用官方公开的公共凭据（`client_id=ymgal`，供学习 / 实验），构建期顺序请求、800ms 间隔并对 429 退避，匹配结果落 `data/build/ymgal-map.json`；有匹配的条目再逐条取详情补 `extensionName` 别名（同样 800ms 限速）。也可用环境变量 `YMGAL_CLIENT_ID` / `YMGAL_CLIENT_SECRET` 覆盖。数据非商业用途，本站已在页脚与文档标注月幕 Galgame 来源。

### 构建缓存（`data/build/`，不入库、不上线）

共 37MB / 378 个文件，分三类（2026-11-30 审计）：

- **在用**：14 个文件、24.5MB，脚本按名引用，删掉会导致相应脚本重新全量抓取。主要有 `vndb-titles.json`（68k 部标题索引，15.7MB，`fetch-vndb-titles` 可增量续抓）、`ymgal-index.json`（31.7k 部，6.1MB）、`vndb-map.json` / `ymgal-map.json`（匹配结果）、`vndb-relations.json`（官方关系边表）、`main-vndb-staff.json` / `main-vndb-tags.json`、`bgm-details.json` 与 3 个 `bgm-related-*.json`。
- **旧管线年份桶**：336 个 `*-YYYY.json`、2.7MB，早期按年份分页抓取留下的分桶缓存，当前脚本不再读取。
- **一次性扫描输出**：28 个（`adv-fill-*` / `g-fill-*` / `t424c-fill-*` 等）、6.0MB，旧 heuristic 扫描的中间结果。

后两类共 8.7MB 已无引用，需要腾空间时可直接删除（重跑对应脚本会重新生成）；删除属手工操作，未写入任何自动脚本。

### 一次性 / 诊断工具

以下命令不进日常管线，只在排查或批量修整时手动跑；默认大多是预演，写库要加 `--apply` / `--write`（脚本头有用法）。

| 命令 | 作用 |
| --- | --- |
| `npm run scan-non-gal` | 按「可玩性主导类型且无 galgame 标签」扫主库疑似非 gal 条目，输出清单；`--write` 合并进 `data/blocklist-main.json` |
| `npm run fix-genre-tags` | 把已入库题材再过一遍关系标签抑制（百合 / 耽美在 RPG / ACT 等玩法主导作品上不采信）；`--apply` 写回 |
| `npm run build-alias-groups` | 重算 `data/alias-groups.js`（同一实体的多写法闭包组）；内容不变不写盘 |
| `npm run fill-title-alias` | 用月幕中文名补主库缺失的标题别名；`--apply` 写回 |
| `npm run scan-dev-dups` | 扫「中英重复开发商」（同一实体两种写法、无映射），输出候选 |
| `npm run merge-dev-dups` | 把上一条确认的重复开发商合并进 `data/dev-alias.js`；`--apply` 写回 |

`npm start` 是本地静态服务（等价 `npx serve .`），不是构建步骤。

## 开发

```bash
npm start          # 本地静态服务
npm run check-data # 数据校验，含补全快照新鲜度守卫
npm run bump -- <版本> # 版本单一源：以 package.json 为准同步 manifest/index（.pwa-kit/bump.mjs，--dry 预演）
npm run check-version # 版本号与文档数字一致性门禁（CI 首步）
npm run check-csp  # CSP 内联脚本哈希门禁；改过 index.html 内联脚本后用 node scripts/check-csp.mjs --write 重算哈希
npm run verify     # Edge/Chrome + CDP 自动验收（316 项，含 Gist mock、离线重开、统计与全部数据文件）
npm run audit -- --check # 文字可见度审计门禁（PC-98 暗色 × 20 种 UI 状态，WCAG AA；报告写 .loop/contrast-report.md）
npm run clean      # 清理 .loop 下的浏览器 profile 与旧截图缓存（保留日志与报告）
npm run a11y       # axe-core 无障碍扫描（WCAG 2 A/AA，报告模式不设门禁；--check 可作硬门禁）
```

CI：`.github/workflows/ci.yml` 在 push / PR 时依次运行 `check-version`、`check-data`、`check-csp`、`verify`、`audit` 与 `a11y`（无障碍扫描以 `--check` 为硬门禁；Linux 下自动使用系统 Chrome）。

### 重建与补全快照

`fetch-games.mjs` 每次重建都会整份重写 `data/galgames.js`，而别名 / 开发商 / 制作人员 / 题材
这些字段是 enrich 脚本补出来的、抓取桶里没有。它们靠 `data/enrich-main.json` 快照在重建时叠回去。

快照必须**先于重建刷新**，否则比快照新的字段会被静默抹掉（v2.31.0 曾因此一次性丢了 877 条别名）：

```bash
npm run snapshot-enrich           # 预演：报告可快照条目与字段覆盖
npm run snapshot-enrich -- --apply  # 写入快照
```

`check-data` 会逐条比对主库与快照，发现「整条缺失」判 FAIL 并提示修复命令；
该检查已做反向验证（人为制造陈旧时必定 FAIL），不是装饰性断言。

交接与会话记录：[HANDOVER.md](./HANDOVER.md)（字段、数据源、风险与后续建议）、[SESSION-LOG.md](./SESSION-LOG.md)（v2.19.0 → v2.31.0 会话过程与提交；v2.32–v2.36 见 HANDOVER 第 69 章）。

## 部署

GitHub Pages：<https://xyykmkefke.github.io/galgame-library/>

详细实现说明见 [HANDOVER.md](./HANDOVER.md)。
