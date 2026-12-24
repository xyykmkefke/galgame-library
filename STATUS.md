# STATUS · galgame-library

- 状态：活跃维护
- 一句话说明：本地优先的 Galgame 浏览与游玩记录 PWA（单文件 `index.html` + `styles.css`，CSP 哈希白名单）。
- 设计 / 验收细节以 `HANDOVER.md`、`AGENTS.md` 为准；本文件只登记状态变更与豁免。

## 2026-12-22 状态入口去重为单一入口 + 320 快照徽标保留语义前缀

来源：两处 P1 体验缺陷。(1) 已加入卡有**一处状态、两个等价入口、三个表达**：`●▾`（`data-act="statusmenu"`）与 `⋯`（`data-act="menu"`）当时打开的是同一个 `#cardMenu`（逐项字符串相等），再加卡面「● 搁置」状态药丸、长按——同一状态被写多遍，冗余且易误读，违反「一个动作一个入口」。(2) `resultbar-320.png` 实测 320 下快照徽标只剩裸日期 `2026-11-29`（`≤360` 媒体查询把「快照」前缀藏掉），紧挨「8918 部 · 全部年份」，极易被读成年份筛选或实时日期；而 light-novel / bangumi 在 320 均保留了语义前缀。

**方案 A（采纳）**：保留 `●▾` 作为**唯一状态入口**，并给它可见文字——显示「状态名 ▾」（如 `搁置 ▾`；未加入仍是 `＋记录`），使其同时承担「状态显示 + 切换」；**移除卡面「● 搁置」状态药丸**；`⋯` 改为**只放非状态动作**（查看详情 / 复制信息），不再与状态入口等价。

- **状态表达只出现一次**：已加入卡 DOM 中状态名文本出现 **1 次**（仅状态入口按钮；封面 `badge.status` 已移除）。未加入卡仍保留「未收藏」空槽提示（非五种游玩状态，不重复）。
- **两个入口职责分离**：`●▾`（`statusmenu`）→ 5 态直选 + 移出我的游玩 + 查看详情；`⋯`（`menu`，`mode='more'`）→ 查看详情 + 复制信息（标题·年份·评分·状态），`#cardMenuOpts` 隐藏、5 个状态项与「移出」不再出现。两者不再等价。
- **核心动作不退化**：未加入卡仍「＋记录」**1 次点击**加入（`data-act="toggle"`，`aria-pressed` 逻辑不变）。
- **无障碍**：`●▾` 与 `⋯` 均 `aria-haspopup="true"` + `aria-expanded`（打开置 true、`closeCardMenu(true)` 归还焦点时置 false）；`aria-label="切换状态（当前：X）"` / `title` 同步；触屏命中 320/390 均 **44×44**；Esc 关闭并归还焦点（实测 focusIsStatusEntry=true、aria-expanded 回 false）。
- **不挤不溢出**：状态按钮 `flex:1 1 auto; min-width:0`，文字 `text-overflow:ellipsis` 兜底；320 卡宽 144px 下「已通关 ▾」文字实测 **未省略**（textClientW 42 = scrollW 42）。
- **卡高 / 首卡 top 不变**：390 卡高 359→359、首卡 top 222→222；320 卡高 295→295、首卡 top 218→218；1440 top 158→158；320/390/1440 横向溢出 0。
- **深色对比**：状态入口文字 `--accent #fbd292`（复用既有 `.ctool.on` 基线）对合成底 `rgb(40,35,29)` 实测 **10.9:1**（≥4.5）。
- **320 徽标**：`≤380` 用最短语义前缀「截至」代替「快照」（与 cs2「截至」口径统一）；`≤348`（覆盖 320）「截至 2026-11-29」放不进同一行时，退化为**省略年份**的「截至 11-29」——仍有语义前缀、不裸日期、不截断、不把「8918 部」挤成两行。320 实测：徽标可见「截至 11-29」、`#resultLabel` 1 行、横向溢出 0、卡高 295 / 首卡 top 218 不变；390/1440 徽标仍「快照 2026-11-29 · Bangumi/VNDB/月幕」（未改口径，属全量模式）。完整 `2026-11-29` 仍保留在 `<time>` 文本与 `datetime` 属性（仅窄屏隐藏渲染，供无障碍/复制）。
- **verify 断言调整（2 处，语义仍真实）**：① 作品一览「馆藏阵列」由判「封面状态章」改为判「状态入口存在」（`[data-act="toggle"],[data-act="statusmenu"]`），因已加入卡不再有封面药丸；② 「加入后显示想玩」由读 `.badge.status` 改为读状态入口按钮 `.ctool-status-text`。其余 3 处「点 `statusmenu` 开菜单→点 `#cardMenuRemove` 移出」的原断言**不变**（移出仍在状态菜单内）。
- 门禁：check-csp 2/2（内联改后 `--write`）、check-version 69/69、check-data 0 问题、verify 全部通过。

## 2026-12-22 卡片勾号→状态切换入口（语义陷阱修复）

来源：`index.html` 卡片操作按钮「已加入」态显示 `✓`（视觉读作「已标记/已完成」），但点击执行 `toggle`→移出并 toast——**破坏性动作伪装成状态标记**。外部基准要求「核心动作（加入）1 次点击」，而「移出」必须是显式动作、不能藏在状态符号下。

- **已加入态**：图标 `✓` → `●▾`（状态点 + 下拉箭头），`data-act` 改为 `statusmenu`；点击打开既有 `#cardMenu` 5 态菜单（想玩/在玩/搁置/已通关/弃坑），就地切状态、**点完不关闭卡片上下文**；`aria-haspopup="true"` + `aria-expanded`（去掉误导性 `aria-pressed`），`aria-label="切换状态（当前：X）"`，`title="切换状态"`。
- **未加入态**：保持 `＋记录`，`data-act="toggle"`，1 次点击直接加入（「核心动作 1 次点击」不变）。
- **移出**：收进菜单内 `#cardMenuRemove`，并补齐与详情/主按钮一致的 **toast 撤销**（`rprev` 快照 + `clearDeleted` 恢复）。
- **键盘/无障碍**：原生 button 天然 Enter/Space 开菜单；Esc 关闭并经 `closeCardMenu(true)` 归还焦点到 `●▾`；菜单展开时 `aria-expanded=true` + accent 边框反馈。
- **触屏**：`●▾` 命中区 44×44（既有 `pointer:coarse,(max-width:768px)` 兜底）；菜单项沿用既有 44px。
- **卡高/top 不变**：仅换按钮内字形（行内 `line-height:1`），390 卡高 359→359、首卡 top 222→222；320 卡高 295、首卡 top 218（≤220）、横向溢出 0。（hover 的 `.card:hover{translateY(-1px)}` 是既有行为，非本次改动。）
- **对比**：`●▾` 继承 `.ctool.on` 的 `--accent #fbd292`，对 `accent-soft` 底约 11:1（≥4.5）；本仓仅深色主题（`data-theme="dark"`）。
- **verify 断言调整**：3 处「点 toggle=移出」改为「点 ●▾ 开菜单 → 点 #cardMenuRemove 移出」（还原 7 张 / 删除墓碑失败 / 导出墓碑），语义仍真实。
- 门禁：check-csp 2/2（内联改后 `--write`）、check-version 69/69、check-data 0 问题、verify 316/316；Playwright 独立 profile 验收 16/16。

## 2026-12-22 数据快照徽标（结果条显示来源与新鲜度）

来源：本仓 8918 条为**镜像快照**，「用户看到旧数据会做错误决定」比缓存算法更重要——来源与新鲜度必须常在界面可见，而非只在页脚。此前来源 / 快照日期仅页脚 `#dataUpdated` 可见，列表里看不到。

- 新增 `.snapshot-badge` 于 `.resultbar` 内、`#resultLabel` 之后：`快照 <time id="snapshotDate"> · Bangumi/VNDB/月幕`，`title="镜像快照，非官网实时数据"`。
- **同源同值**：`#snapshotDate` 的 `datetime`（= `META.generatedAt` 的 ISO）与可见日期 `YYYY-MM-DD` 均在 `renderDataUpdated()` 内与页脚 `#dataUpdated` 一并填充（同一次取值，不二次取）；`META` 缺失时两处均显示「时间未知」。
- **超期弱提示**：快照距今 >180 天加 `.is-stale`（`opacity:.8`，中性变淡，非红/琥珀警报），末尾追加 `（N 个月前）`。
- **暗色对比**：`--text-3 #d8d8e0` 对 `--bg #09090b` 实测 14.04:1；`.is-stale` 变淡后 9.08:1，均 ≥4.5:1。
- **响应式不换行/不挤**：`flex:0 1 auto; min-width:0; text-overflow:ellipsis`，复用 `.resultbar` 的 `gap`（不加 `margin-left`，避免双重间隙）。≤380 隐藏来源后缀、≤360 收起「快照」前缀，保证 `YYYY-MM-DD` 永不被省略号截断；`#toSearch`（`margin-left:auto`）仍贴右。
- 三档视口实测（headless Edge）：`.snapshot-badge`/`#resultCount`/`#toSearch` 三者矩形两两不重叠；320 横向溢出 0；390 首卡 top 222（≤253）、320 首卡 top 218（≤220）、结果栏 top 165（≤210）。
- 门禁：check-csp 2/2、check-version 69/69、check-data 0 问题、verify 316/316（内联脚本改后已 `--write` 重算哈希）。

## 2026-12-21 现代克制改版（v2.54.0 之上，视觉与交互层）

依据：`frontend-opt/specs/modern-ux-20261221.md`（用户裁决：全部五仓，层面=交互与现代感，方向=克制高级 / Linear·Vercel·Stripe；裁决顺序：可访问性硬底线 > 现代克制 > 题材身份 > 既有装饰）。

### 放宽的旧宪章条款（四要素登记）

| # | 原条款（PC-98 宪章 / 2026-12-19 口径） | 改版后 | 影响面 | 复查时间 |
|---|---|---|---|---|
| 1 | 零圆角（`*{border-radius:0 !important}`） | 大面/弹层 12、卡片 10、封面/控件 8、小件 6、胶囊 999 | 全站可见组件 | 下次改设计 token 时 |
| 2 | 零阴影 | 极浅两层：`--shadow-1` / `--shadow-2`（浮层）/ `--shadow-hover`（卡片 hover 抬 1px）/ `--shadow-header`（吸顶滚 >8px） | 卡片、弹层、提示条、吸顶头部 | 同上 |
| 3 | 零 transition（唯一允许 `steps()`） | T1 动效 token：`--ease: cubic-bezier(.2,0,0,1)`、`--dur-1: 140ms`、`--dur-2: 220ms`；只动 transform/opacity/color/background-color/border-color/box-shadow；`prefers-reduced-motion` 与设置「减少动效」收敛到 0.01ms | 全站可交互控件 | 同上 |
| 4 | 16 色铺面（蓝块选中 / 荧光黄 / 亮青 / 洋红 / 绿） | 黑底（`#09090b`）+ 白/灰阶（5 档中性）+ 单一琥珀（`--accent #f0b45c`）+ 语义红小点（`--danger`，仅危险/错误/弃坑）；状态靠文案 + 符号 + 小点区分。旧 `--c0..--c15` 变量名保留并映射到新色板，旧规则不再出现彩块 | 全站；对比度重新核对（`audit` 183/183、18520 实例，0 违规） | 下次改 token 时 |
| 5 | 全屏扫描线固定层（`body::after` fixed repeating-linear-gradient） | 移除；封面扫描线叠层、ADV 场景网格装饰一并移除（封面原图直达） | 全站；`z-index: 2147483647` 同时清除（zIndexWars 1→0） | 永久 |
| 6 | 2px 硬框 / 双线 | 1px 低对比边（`--line #26262c`，hover/焦点邻近 `--line-strong #3a3a43`） | 卡片、按钮、输入、弹层 | 下次改 token 时 |
| 7 | 遮罩口径例外 G-9：`.modal-mask` 与 `.help-mask` 统一 `rgba(0,0,0,.62)` | 两者与筛选面板遮罩统一走 `--mask: rgba(0,0,0,.55)`（55% 黑），仍保持「同类遮罩同值」 | 详情 / 帮助 / 设置 / 云同步 / 筛选面板 | 下次改遮罩时 |
| 8 | 详情 = ADV 舞台（场景网格 + 底部对话框） | 改为居中圆角 12 面板（移动端底部面板），`opacity + translateY(8px) + scale(.98)` 220ms 进入；`#modalScene` 装饰层隐藏，信息区封面常显；对话框语义（`role=dialog` / `aria-modal` / 打字机标题）保留 | 详情弹层（`#modal`） | 下次改详情结构时 |
| 9 | 顶部筛选多行常显（年份行 + 12 个控件） | 桌面：刊头 1 行 + 主筛选 1 行（年份 / 题材 / 排序 + 按需清除）+「筛选」按钮开居中面板；其余条件常驻 `#filtersExtra`（面板内 2 列栅格 +「高级筛选」折叠）。移动端不变（仍由「筛选」开底部 panel） | 桌面首屏；移动首卡位置 / topControl 不回退 | 下次改筛选行时 |

未放宽的硬底线：触屏命中 ≥44px、桌面 ≥24px、相邻 ≥8px、任何可见文字 ≥12px、正文 ≥14px、移动表单输入 ≥16px、320 无横向溢出、focus-visible 统一 `2px solid var(--accent)`、正文对比 ≥4.5:1。卡片辅助信息（评分/平台/状态章 12px、副标题 13px、目录字段 12px）属元信息，不属正文。

### 2026-12-21 交互基线（T1–T12）落地

- 新增：`/` 聚焦搜索（原有）、搜索框有值时出现 × 清除按钮（`#searchClear`，CSS `:placeholder-shown` 显隐，点击清空并回焦）、吸顶头部滚 >8px 加细分隔 + 极浅阴影、所有弹层（详情 / 筛选面板 / 帮助 / 设置 / 云同步）打开时锁 body 滚动、关闭归还焦点（筛选面板回到「筛选」按钮）、按钮/卡片/年表 `:active` 按压缩放、视图切换 140ms 淡入。
- 保留：Esc 关最上层弹层 / Esc 清空并失焦搜索、`?` 帮助、`Ctrl/Cmd+K` 聚焦搜索、卡片 roving tabindex 与方向键、长按快捷菜单、`I` 统计、`R` 摇一部、快捷键帮助。
- 调整：筛选面板在桌面也可由「筛选」按钮打开（不再在 resize 时自动关闭）；Toast 改为底部居中、可淡入淡出、无操作 1.8s 自动消失。

### 门禁结果（2026-12-21）

- `npm run check-csp`：OK（内联脚本 2 个，CSP 哈希 2 条；`--write` 已重算）。
- `npm run check-version`：69/69。
- `npm run check-data`：0 问题。
- `npm run audit -- --check`：通过（覆盖文字实例 18520，去重组合 180/180（另一轮 183/183），0 违规；同值 `--mask` 改动后复跑仍 0 违规）。
- `npm run verify`：305/305。其中 2 条旧视觉断言按新规范改判读（项数不变，文档计数 305 仍一致）：
  1. 「全屏扫描线叠层存在」→「全屏扫描线固定层已移除」；
  2. 「全站无 transition」→「动效 token 生效（--ease / --dur-1 140ms / --dur-2 220ms）且控件有过渡、只动合成属性、reduced-motion 收敛」。
- `audit-rules.mjs`（1280/1024/390/320）：`<12px` 0、`<24px` 0、`m390` `<44px` 0、`overflowX` 全 false；`m390` topControl 199px（阈值 ≤210）、`n320` topControl 199px（阈值 ≤220）、移动首卡 top 252px（≤253）。`<14px` 读数 240 → 973（新增均为卡片辅助信息 12–13px：badge / sub / meta，见「已知缺口」；正文与控件仍 ≥14px，移动表单输入 16px）。
- 静态审计（ui-commercial-critic static-audit）：hardcodedColors 5→0、nonCompositedTransitions 0、zIndexWars 1→0、importantCount 5→4、hiddenInteractiveRules 1（持平）、unsafeHoverRules 18→17。

### 已知缺口

- 卡片元信息（rating/plat/status 12px、sub 13px、meta 12px）回到 12–13px 档（此前 2026-12-18 可读性层统一抬到 14px）：为 120px 卡片留出封面主角与信息密度，属元信息不属正文；若后续收到可读性反馈再统一抬档。
- `AGENTS.md` 的「遮罩口径例外（G-9）`rgba(0,0,0,.62)`」文字未改，实际口径以本文件 #7 与 `--mask` 为准（.55）。
- 移动端 5×2 菜单在 320 宽度下 4 字项折行：已把 ≤360 字号收到 13px 并去掉左右内距以避免折行（高度仍 44px）。

### 2026-12-21 晚：第三轮竞品驱动 UX（v2.55.0 / v2.56.0）

- v2.55.0：`data-density` 真正生效（std 2 列@390 / 5 列@1440，compact 还原 3/7 列）、字阶 8→5 档、卡片透明底去硬边、操作行 hover/focus 才抬琥珀、移动导航单行横滚；topControl 23.8%→18.6%、axes 20→8、nonText 485→5。
- v2.56.0：状态修改全链路 Undo + `1–4` 快捷键 + 焦点回卡；`#heat` 评分可信度（100/1000）与详情热度/票数档；时长 `N 小时 · ≈M 个晚上 · 置信度`。
- 验证：`npm run verify` 311/311；`check-version` 69/69；`ux-round2-20261221/release-galgame` gatekeeper PASSED（APCA 0 / 遮挡 0 / 拥挤 0；保留 H03 原生 select 8 个与 A01 冷启动 p50=79ms 两条既有类型 waiver）。

### 2026-12-21 深夜：R4-C 收口（空态 / 卡片基线 / 侧栏搜索 / 排序归位）

只动 `index.html` / `styles.css`（不改数据、不改版本号）。

1. **统一空态 `.page-empty`**：新增「一句话标题 + 一句说明 + 1 个琥珀主按钮」结构，接入六个统计类全屏分页——系列 / 制作人员 / 开发商 / 题材 / 平台 / 足迹。区分「数据里根本没有」与「筛选/搜索后为空」，前者动作「返回作品一览」、后者动作「清除筛选」（就地清空 `seriesQuery`/`devQuery`/`staffQuery` 与「只看…」开关并重渲染）。修复 R3 记录的「系列一览空结果是整屏纯黑、用户分不清没数据/没结果」。
2. **侧栏搜索 placeholder 短文案**：桌面改为「搜索游戏名 / 别名」（移动端保持「搜索游戏名 / 别名 / 拼音」），完整语法留在 `aria-label` 与「搜索语法」折叠。并让空态输入框在 `:placeholder-shown` 时不占用右侧 44px 的 × 清除位，把空间让给 placeholder，确保桌面侧栏宽度内不截断（顶栏 `<script>` 内联片段改动，已 `check-csp --write` 重算哈希）。
3. **卡片标题 2 行预留**：`.card .title` 各生效分支补 `min-height` 与既有 `max-height` 同值（base 2.7em / 15px 2.8em / 16px 2.8em / compact 2.9em），`-webkit-line-clamp:2` 不变；1 行题与 2 行题统一占 2 行高，meta 与「+记录」在卡内固定落点（实测首行 meta 顶全部 425px、`+记录` 全部 446px，逐卡一致）。
4. **排序控件归位**：桌面（≥769、作品一览）用 `syncPrimaryRowPlacement()` 把「全部题材 / 按评分 /（按需）清除筛选」搬进结果行右槽 `#resultbarSort`，与「N 部 · 全部年份」同一基线（计数左、排序右），不再浮在内容标题上方形成两条「顶」；移动端保持原位（顶部筛选整行隐藏、改由「筛选」面板承载），面板开关时幂等搬回。

**尺寸实测**（`audit-round3-20261221/r4c/measure-*.json`）：390 首卡 top 218（≤253）、topControl 165（≤210）、320 topControl 165（≤220），四视口 `overflowX` 全 false、`ovfPx` 0（`audit/audit.json`：<12px / <24px 全 0）。桌面 1440 首卡 top 158、结果行高 47、无横向溢出。

**门禁**：`check-csp` OK（内联脚本 2 / 哈希 2，已 --write）；`check-data` 0 问题；`npm run verify` 311/311（含「全程无 JS 异常」「移动筛选抽屉可打开」及系列/排序/结果栏断言）。`check-version` 68/69：唯一 FAIL 为「`clean` 脚本未写入 README」——由并行提交 `a0496ea`（fix(verify)：补看门狗与 clean.mjs）引入，非本轮 UI 改动；本轮 `git status` 仅 `index.html`/`styles.css`/`STATUS.md`。

**风险**：标题 2 行预留让「整行都是短标题」的行高 +≈23px（390 首卡高 336→359），一屏条数略减；桌面因栅格已按行内最高卡拉伸，行高基本不变（首卡高仍 355）。首卡 top 与 topControl 不受影响（标题在卡内、封面之下）。截图：`frontend-opt/evidence/audit-round3-20261221/r4c/{empty-series-390,empty-series-1440,desktop-1440,mobile-390,narrow-320}.png`。

## 2026-12-21 旧样式层清理（R4-I）

只动 `styles.css`（不改内联脚本 / 数据 / 版本号，CSP 哈希不变）。目标：删死代码、视觉零变化。方法全程可复现，脚本落 `.loop/`（gitignore）。

### 采样状态与方法

- **CSS coverage**：playwright 启动本机 Edge，CDP `CSS.enable` + `CSS.startRuleUsageTracking` → 单会话内顺序走完 7 个状态 → `CSS.stopRuleUsageTracking`（自然合并）：①作品一览 1440；②详情面板；③统计全屏页；④系列页；⑤设置弹层；⑥帮助弹层；⑦移动 390 筛选面板展开（含高级筛选）。以 `CSS.getStyleSheetText` 的字符偏移对齐 `ruleUsage` 的 `startOffset/endOffset/used`，切片即得每条规则的原文选择器。
- **DOM 存在性探针**：另一脚本种子化「我的游玩」记录覆盖 `done/doing/want/drop` 四态 + 批量选择，再遍历全部可达页面（作品/记录/批量/系列/人员/开发商/题材/平台/足迹/统计/系统/详情/设置/云同步/帮助/搜索有值/390 面板+高级）累计「存活 DOM 中出现过的 class/id 词元」（346 个）。用于判定「选择器指向的类/ID 是否真的存在于模板」。
- 覆盖率读数：顶层普通规则 700，used 442，unused 258。

### 删除（3 条规则 / 3 行；整文件 2183 → 2179 行）

仅删**同时**满足「所有状态 coverage unused」+「选择器 class/ID 在 `index.html` 全文与存活 DOM 均为 0 次、且无动态拼接（前缀/后缀拼串）证据」的整条规则：

| 行 | 规则 | 判定 |
|---|---|---|
| 787（旧层） | `.popmenu-empty { color: var(--c7); padding: 6px }` | `popmenu-empty` 全仓 0 次引用 |
| 1402（现代层） | `.icon-btn { width:44px; … border-radius: var(--radius-pill) … }` | `icon-btn` 全仓 0 次引用（按钮均用 `.btn`/`.ctool.icon`） |
| 1990（现代层） | `.popmenu-empty { color: var(--text-3) }` | 同上 |

> 达 15% 阈值后的保守收口：若把「同选择器逐属性完全覆盖」的旧层也算入，可删量远超 15% 文件行数，故按门禁**只删「选择器在 DOM 中不存在」这一档**（最安全），其余全部列入未删清单。

### 保留（unused 258 中 255 条不删，原因分档）

- **excluded-selector 44**：伪类/伪元素/属性/媒体选择器（`:hover` `:focus-visible` `::before` `[hidden]` `[data-density=…]` `[data-motion=…]` 等）——条件或状态相关，无法判定死。
- **token-exists 210**：选择器类/ID 在 DOM 真实存在，属「被同选择器/更高特异性后置规则逐属性覆盖」的旧 PC-98 层（如 `.btn.danger` / `.card.selected` / `.card .badge.plat` 等各出现两次靠后置覆盖）——属"覆盖"档，超阈值按规不删。
- **状态未触发但真实存在**：`.skel-*`（懒加载骨架，coverage 在 ready 后才采、已消失）、`.empty-actions`/`.page-empty`（空态，仅筛选为空时渲染）、`.hlabel`/`.hchip`/`.hdel`/`.hclear`/`.hitem`（搜索历史，无历史时不渲染）、`.chipbtn`（条件芯片）、`.tl-head`/`.st-group`（分组时间线，需对应数据）——coverage 未命中属"状态未覆盖"，删之可能复活/破坏。
- **!important 1**：`html[data-motion=reduce]` 减少动效兜底；**no-token 1**：`mark` 元素选择器（无类/ID 可比对）。
- 另：`.popmenu-empty` 作为一个惰性选择器片段仍留在 L1151 的 `--ink-2` 共享选择器组内（该组规则被大量真实类使用，非"整条规则"，不删；片段不匹配任何元素，视觉无影响）。

### 视觉零变化验证（0 像素差异）

- 7 状态前后截图（同视口/同数据/同滚动位；截图时阻断外链封面图与 CDN 字体、`reducedMotion: reduce` 固定动效以保证确定性）：作品一览 1440 / 详情 / 统计 / 系列 / 设置 / 帮助 / 移动 390 筛选展开。
- pixelmatch（threshold 0.1）逐张比对：**7/7 全部 0 diff px（0.0000%）**。

### 门禁

- `npm run verify`：311/311（含「全程无 JS 异常」「移动筛选抽屉可打开」「移动端高级筛选可展开」等）。
- `npm run check-version`：69/69。
- `npm run check-data`：0 问题。
- `check-csp`：未改内联脚本，哈希不变，无需重算。

**风险**：本轮删除的 3 条规则选择器在任何可达状态均不匹配任何元素，风险≈0；余下 255 条 unused 以"覆盖/排除/状态未覆盖"保留，属后续可逐属性比对的候选，但不在本轮（超 15% 保守收口）范围内。

## 2026-12-21 · R4-J 旧样式层二次收口（把「token-exists 覆盖型」逐条实证）

只动 `styles.css`（不改内联脚本 / 数据 / 版本号，CSP 哈希不变）。承接 R4-I 遗留的「token-exists 覆盖型」旧层候选（210 条 total 中位于旧段 `lineStart<1309` 的 **122 条**），本轮改为**逐条实证 + 属性支配双判据**，只删「证明删除后 20 个状态像素 0 差异且 computed style 0 差异」的规则。

### 方法（脚本落 `.loop/refactor/`，gitignore）

1. **候选重解析**：R4-I 的 `report.json` offset 早于 `79ae793`（删了 3 条）已陈旧，故直接从**当前** `styles.css` 用同源解析器重解析，按选择器文本匹配出旧段候选 **122 条 / 191 行**（`build-candidates.mjs`）。
2. **属性支配（确定性判据，状态无关）**：一条旧规则当且仅当「它声明的每个属性（含简写→长写展开，如后置 `border` 覆盖前置 `border-color`）」都被**后置、含同一（个体）选择器**的规则重新声明，才判为「完整覆盖 → 可删」。级联里后置同选择器必然覆盖，故此类删除对任何状态都零影响。命中 **30 条**（`analyze-dominance.mjs`）。
3. **多态实测（权威判据）**：playwright + 本机 Edge，播种 done/doing/want/drop 四态，遍历 **20 个可达状态**——作品一览 1440 / 长按卡菜单 / 详情 / 记录 / 记录批量 / 系列 / 人员 / 开发商 / 题材 / 平台 / 时间线 / 统计 / 系统 / 设置 / 云同步 / 帮助 / 搜索有值 / 移动 390 首屏 / 390 筛选面板 / 390 高级筛选。每状态同时产出**视口截图**（阻断外链、`reducedMotion`）与**全量已渲染元素 computed style 快照**（~3300 元素/态，含 ::before/::after）。删除候选后重测 → 逐态比 screenshots（pixelmatch）+ computed（逐元素逐属性）（`measure.mjs` / `compare.mjs` / `delete.mjs`）。
4. **先整删 122 条跑一遍**：12/20 状态出现 diff（卡片边框色、时间线内距、系列/平台/题材栅格列宽、云同步标签块级化、搜索芯片左距等）——**证明这些旧规则确实仍在生效，并非被覆盖**，遂逐簇回退。

### 删除（41 条规则 / 79 行；全文件 2179 → 2100 行）

- **属性支配型 30 条**（后置同选择器逐属性完整覆盖）：`.btn.danger`、`.notice-close, .install-tip .x`、`.slots-head b`、`.card .badge.plat`、`.card .badge.upcoming`、`.minebar .stat`、`.minebar .stat b`、`.syncstate{,.ok,.err}`、`.bulk-count`、`.cardmenu-title`、`.cardmenu-detail`、`.detail-cover span`、`.status-opts button.active`、`.toast.sysmsg #toastAct`、`.sync-desc,.sync-tip`、`.sync-status{,.ok,.err}`、`.stat-cards.coverage .stat-card.zero b`、`.card .sub`、`.card .badge.status.s-doing`、`.card .badge.status.s-drop`、`.syncstate.err,.sync-status.err`、`.card .badge.score.none`、`.card.picked`、`.card.selected`、`.btn.danger` 等（含现代层后置的 `.badge.upcoming/.status.s-doing/.s-drop/score.none/.card.picked/.card.selected`）。
- **ADV 舞台型 11 条**（现代层 `#modalScene`/`.modal-scene` 恒 `display:none`，选择器永不渲染）：`.scene-cover`、`.scene-cover img`、`.scene-stage`、`.scene-sky`、`.scene-far`、`.scene-msg`、`.scene-head`、`.scene-name`、`.scene-tag`、`.scene-line`（旧 L598）、`.scene-line`（L949）。

> 整删 122 条实测 12 态 diff，故「覆盖型」并非真被覆盖；本轮只收真正冗余的 41 条。

### 保留（余下 81 条，均未通过零差异证明）

- **仍在生效 28 条**：至少一个声明属性无任何后置规则重新声明（是唯一来源）——如 `.card .badge.status.s-done/.s-doing/.s-want/.s-drop` 的 `border-*-color`、`.card.selected/.card.picked` 的 `border-*-color`、`.card .sub` 的 `overflow/white-space/text-overflow`、`.sync-label/.sync-panel/.sync-actions`、`.slots-head`、`.grid.mine-mode{,.timeline}`、`.status-opts button`、`.search-syntax summary/div`、`.row2 .btn.primary`、`.cardmenu-opts` 等；删之实测改变渲染。
- **状态未覆盖 47 条**：仅懒加载骨架（`.skel-*`）、搜索历史（`.hlabel/.hitem/.hchip/.hdel/.hclear`）、空态（`.empty*/.empty-actions`）、续玩卡（`.continue-*`）、时间线分组（`.tl-*/.st-group`）、长按菜单（`.popmenu*`）、记录三栏（`.selbox/.minebar/.bulkbar`）、条件芯片（`.chipbtn`）等瞬态/需前置数据才渲染；正向渲染的（如 `.tl-*` 在时间线页）删之实测 diff，其余无法在当前样本稳定复现 → 不删。
- **交互态 6 条**：`:hover`/`:focus`（`.pill:hover`、`.inlink:hover`、`.cardmenu-opts button:hover`、`.sim-card:hover`、`button.bar-row:hover .lbl`、`.footer-link:hover`）——静态截图无法触发，删前无法证明零差异 → 不删。

### 验证（视觉零变化，20 状态全 0）

- computed style diff = **0**、pixel diff = **0**（20/20 状态，含任务要求的 7 个：作品一览 1440 / 详情 / 统计 / 系列 / 设置 / 帮助 / 移动 390 筛选展开）。
- 尺寸实测（`.loop/refactor/size.mjs`）：390 首卡 top **218**（≤253）、结果栏 topControl **165**（≤210）；320 首卡 218 / 165、**无横向溢出**（scrollW=innerW）；1440 首卡 158、结果栏 111——与改前逐值一致。
- 门禁：`npm run verify` **311/311**；`check-version` **69/69**；`check-data` **0**；`check-csp` **OK（2/2，未改内联脚本，哈希不变）**。

**风险**：删除的 41 条为「级联完整覆盖」或「恒 hidden 的 ADV 舞台」，20 状态像素与 computed 双 0，风险≈0。剩余 81 条为真实生效 / 瞬态需数据 / 交互态，本轮不删；其中 `:hover`/`:focus` 与骨架/历史/空态类需专门的 hover 模拟与种子数据采样才能继续收口，留待后续。

### R4-J 补：残留伪元素 `.scene-stage::before` 清理

R4-J 删 `.scene-stage` 本体后，其伪元素 `.scene-stage::before`（旧 ADV 舞台近景地面网格叠层）仍残留在 `styles.css:528`。判定：①父规则 `.scene-stage` 已在 `877a10a` 删除；②`#modalScene`（`.modal-scene`）在现代层恒 `display:none`（L1753），其内 `.scene-stage` 永不渲染，`::before` 无从生成。删除该伪元素规则及其相邻、描述已删场景（三段网格 / 台词条 / 名字牌）的陈旧注释，共 **18 行**（2100→2082）。

- 全量扫描 `::before`/`::after`：其余 12 处伪元素规则的父类均在存活 DOM（`.card .cover`、`.card .badge.status/.upcoming`、`.status-opts button.active`、`.search-syntax`、`.row2 .btn.primary`、`.years .pill.future`、`#advFilterToggle` 等），全部保留。
- 删除选择器复核：R4-J 删过的每个选择器（`.badge.upcoming/.plat/.score.none`、`.badge.status.s-doing/.s-drop`、`.card.picked/.selected`、`.card .sub`、`.btn.danger`、`.syncstate/.sync-status`、`.status-opts button.active` 等）均仍有后置权威规则存活，无选择器丢失样式（含未在探针样本内渲染的 `upcoming` 徽章，仍由 L1587 生效）。
- 验证：删后重测 **20 状态像素 0 / computed 0**（该规则不在渲染路径，diff 本就看不到，判定依据为「父规则已删 + 父容器恒 hidden + 选择器在渲染 DOM 中 0 渲染」）；`npm run verify` 311/311、`check-version` 69/69、`check-data` 0、`check-csp` 2/2。

## 2026-12-21 · R4-K TBT 归因（结论：非回归）+ 页头变量强制重排修复

背景：外部 probe 报 `TBT≈316ms / A01 p50≈144ms / 单次长任务 298ms`，怀疑 `syncPrimaryRowPlacement()` 在 render 后搬 DOM 触发整页重排。

### 归因（先证后改，未盲改）

- **`syncPrimaryRowPlacement` 不是原因**：页面内给 `Node.prototype.appendChild` 打点，搬 `#primaryRow` 实测 **0.2ms**；且在 `render()` 内它（L3285）先于 `gridEl` 插卡（L3310）执行，搬的是单个小行控件。
- **真实归因**：CDP CPU profile + `Performance.getMetrics`，390 移动 DPR=2 冷启动——长任务构成是 **浏览器布局/渲染**（`LayoutDuration≈285ms`、`RecalcStyle≈132ms`，`ScriptDuration` 仅 ~82ms；self-time 里 `(program)` 最高，JS 函数都很小）。`set innerHTML`（240 卡 ~13–20ms）×3 次 + 每次整页布局。**瓶颈 = 240 张卡的一次整页布局（~255ms one-shot task），与 JS/搬 DOM 无关**。
- **确认与卡数线性相关**：把 `PAGE_SIZE` 临时改 60 → 该事件 `LayoutDuration 285→146ms`、`TBT 424→162ms`、最大任务 `255→135ms`（已还原）。
- **证伪「回归」**：把仓库回到 R4 之前的 **v2.56.0 提交 `adf3cb0`**（worktree，数据字节一致 / 同为 PAGE_SIZE 240）跑同一 probe 两次：`TBT=274 / 311ms`、`A01 p50=142 / 143ms` —— 与当前（`332 / 258ms`、`144 / 130ms`）**统计上相同**。即 ~250–330ms TBT / ~140ms p50 是该应用在本机环境下 **240 卡的固有布局成本，R4 之前就是这样**，并非 R4/R4-C 引入；外部 114ms 基线在本机不可复现（环境/负载差异）。

### 修复（只是顺手消掉一个真实反模式，非 TBT 主因）

`initHeaderHeightVar/syncHeaderH`（B-01）用 `header.offsetHeight` 读高度并写根变量 `--header-h`：读 `offsetHeight` 会**强制同步整页布局**（此时 240 卡已插入），且 init / ResizeObserver / `load` / `fonts.ready` 多处触发 → 反复强制重排（1440 视口 CPU self-time `syncHeaderH 203ms + 初始 101ms`）。改为 ResizeObserver 回调直接用 `borderBoxSize`（等价 offsetHeight、不强制布局），去掉 `load`/`fonts.ready` 的重复读取，写变量前做「值未变则不写」守卫并取整（`--header-h` 只被 `.advmenu` sticky 与 `html scroll-padding` 消费，与网格无关）。效果：1440 首个脚本任务 **386→79ms**（`syncHeaderH` 从 top self-time 消失）；390 冷启动因瓶颈在卡布局本身，TBT 未变（符合预期）。

- 验证：20 状态 computed/pixel **0 diff**；`verify 311/311`、`check-version 69/69`、`check-data 0`、`check-csp 2/2`（`--write` 已重算哈希，脚本数仍 2/2）。

### 建议（waiver）

240 卡在 390 DPR=2 的一次性布局是该规模的固有成本，基线提交同样 `TBT>200 / p50>50`。要真正压到 200 以下需 **`content-visibility:auto` + `contain-intrinsic-size`**（跳过屏幕外卡片布局 / 绘制）或**分帧惰性渲染**——前者会改变屏幕外卡片的布局盒（与本项目「20 状态 computed 0 diff」的严格口径冲突，需改用「像素 + 可见区 computed」校验），后者在无 content-visibility 时 append 会 O(n²) 重排。二者均为架构级改动，建议单独排期；本轮按既有 **A01/A07 waiver** 口径登记（既有基线同样命中）。

## 2026-12-21 · R5-A 首屏 TBT 收口（移动端 content-visibility）+ 零过渡交互元素收敛

只动 `styles.css`（`index.html` 未改，CSP 哈希不变）。承接 R4-K 结论（240 卡一次性布局 = 首屏 TBT 主因）落地其「建议」中的架构级手段。

### 1. 首屏 TBT：移动端 `content-visibility:auto` + `contain-intrinsic-size`

- **做法**：仅对 `≤768px` 的 `.card` 加 `content-visibility: auto`，让屏外卡片不参与布局与绘制；`contain-intrinsic-size: auto <H>px` 给屏外卡片兜底高度。`<H>` 取「内容盒」高度 = 实测 border-box 卡高 −（2×padding + 2×1px border），std 减 26、compact 减 10：390 std=333 / compact=265，≤360 std=296 / compact=237。
- **为什么不加桌面（≥769）**：桌面卡片宽为分数（1440 下 174.39px），layout containment 会改变字形光栅化，与「1440 可见区像素 0 差异」硬约束冲突（实测 0.59% AA-only 差异，几何逐元素一致）。桌面首屏本已很快（R4-K 页头重排修复后首脚本 ~79ms），故桌面保持原样、像素 0 差异。
- **为什么不用分帧 rAF 追加**：实测 `content-visibility` 单独的冷启动 TBT 已到 ~7–8ms；分帧追加若无 containment 会 O(n²) 重排（R4-K 已证），有 containment 则同样触发上面桌面 AA 问题，且 A01 已被数据解析下限卡住（见下），分帧无额外收益，故不引入（`index.html` 零改动、CSP 不变、无 roving/loadMore 副作用）。
- **两次 probe（本机 Edge，390 DPR2 冷启动）**：

  | 轮次 | TBT | CLS | A01 p50（coldStart 取中位） | 说明 |
  |---|---|---|---|---|
  | A | **7ms** | 0 | 58ms（[65,58,54]） | A05 已消除 |
  | B | **8ms** | 0 | 60ms（[61,60,56]） | A05 已消除 |

  对比基线（同一探针）：TBT 126–311ms、A01 p50 74–101ms。**TBT 目标 ≤200ms 达成（7–8ms）**。

### 2. A01（最长任务 ≤50ms）未达成 —— 归因与 waiver 申请

- 记录到 3 次冷启动最大长任务在 **54–65ms**，且该长任务发生在 **DCL 之前、`#grid .card` 数量为 0** 的时刻（页面内打点：`longtask@~110ms, cards=0`）；LoAF 的 `scripts=[]`、CPU profile 中无任一 JS 函数 self-time >14ms（`(program)`/编译占大头）。即残留下限来自**同步解析并编译 6 个数据 JS**（galgames 824KB + ymgal 257KB + vndb 145KB + alias-groups 106KB ≈ 1.3MB，HTML 解析期同步执行），是**加载数据集本身**的固有成本，非卡片布局、非 UI 代码可拆分（外链 `<script>` 无 `defer/async` 语义变更空间，改动即影响首屏数据可用性与 CSP/首屏条数）。content-visibility 已把卡片布局那一轮的 149ms 长任务消掉，A01 从 74–101ms 降到 54–65ms（中位 58–60）。
- **申请**：A01 p50 ≤50ms 在本机对 1.3MB 同步数据集不可达（基线分支同样命中）。按 R4-K 既有 A01 waiver 口径登记；如要真正 <50ms 需改数据加载架构（分包懒加载 / 首屏仅主库），属另立设计决策，不在本轮 UI 范围。

### 3. 零过渡交互元素（A05）：241 → 0

- 来源：`perViewport.mobile-390.dom.transitions`，分类为 **240 × `a.card-link`（卡片主点区）+ 1 × `#skipLink`（跳转链接）**；卡片操作 `.card .ctool` 与按钮此前已有合成过渡，原生 `select/input` 未计入本视口。
- 做法：给 `.card-link`、`.skip-link` 补统一声明 `transition: color / background-color / border-color var(--dur-1) var(--ease)`（140ms，仅合成/非布局属性）。卡片 hover/active 的可视反馈仍由父 `.card`（transform/border/bg/shadow，140ms）承载；`.card-link` 自身补声明避免子级状态变化跳变。`#skipLink` 出现依赖 `left:-9999px→0`（布局属性，按规范不加过渡），只补非布局属性过渡。
- 结果：`noTransitionCount` **241 → 0**（两次 probe 均 0）。

### 4. 20 状态视觉校验（口径变更与理由）

- **口径**：`content-visibility` 让屏外卡片不参与布局，故 computed 快照只比对「与视口有交集的可见元素」，屏外不要求（沿用 R4-K 建议的放宽口径）。截图仍为视口图。
- **方法**：`HEAD` worktree 为基线，播种 done/doing/want/drop 四态，遍历 20 状态（作品一览 1440 / 长按菜单 / 详情 / 记录 / 记录批量 / 系列 / 人员 / 开发商 / 题材 / 平台 / 时间线 / 统计 / 系统 / 设置 / 云同步 / 帮助 / 搜索有值 / 移动 390 首屏 / 390 筛选 / 390 高级筛选），同视口截图 + 可见区 computed（约 40 属性/元素）逐张比对（pixelmatch threshold 0.1 + 逐属性）。
- **结果**：**20/20 状态可见区像素 0 diff**（含 1440 全部 17 态与 390 全部 3 态）；**可见元素 computed 0 diff**。唯一 computed 差异是移动 3 态的 **文档 `scroll-height`**（body/grid 容器 `height`，44938→44956，约 +0.15px/行 × 120 行），来自屏外卡片的 `contain-intrinsic-size` 兜底值与真实值的小数差——属「屏外、不可见」，符合放宽口径，且滚动条无可感跳动。桌面因无 containment 完全 0 差异。
- **不变式**：390 首卡 top / 结果栏 topControl 因像素 0 差异而无变化；四视口 `overflowX` 全 false（含 320）。

### 5. 门禁 & 风险

- 门禁：`verify 311/311`、`check-version 69/69`、`check-data 0`、`check-csp 2/2`（`index.html` 未改，哈希不变）。
- 风险：①**滚动条/总高**：移动端屏外卡片用兜底高，总高与真实差约 +0.15px/行（120 行约 +18px），无可感跳动；`auto` 在卡片首次渲染后记住真实尺寸逐步收敛。②**屏外定位**：`content-visibility` 不改变 DOM 顺序与尺寸，搜索命中/键盘漫游定位不受影响（未引入分帧，无「卡片尚未插入」窗口）。③**桌面/移动分叉**：仅移动端启用屏外跳过，桌面保持原样；跨 768 断点 resize 属极少数场景，属性随媒体查询即时生效，无残留。

## 2026-12-22 · R6 复查修正：content-visibility 断点收窄到 ≤430

- **复查发现（实测）**：原 `≤768` 会在 **431–768 双列区间**翻车——卡宽随视口涨到 366px、真实卡高 **610px**，而 `contain-intrinsic-size` 仍按 333px；768×1024 实测滚到底 `scrollHeight 46658 → 48414（+1756px）`，且继续来回滚会继续增长 → 滚动条变长、内容位移。390 竖屏因卡高 359 与兜底 333+26 吻合，所以未暴露。
- **修正**：`content-visibility` 收窄到 `@media (max-width: 430px)`（竖屏手机，即它原本要解决的场景）；431–768 回退到无兜底的原始行为；`≤360` 档保留。
- **验证**：768×1024 复测 `deltaScrollH=0`（屏外卡真实高 610）；390 探针 `TBT 54ms`（<200，基线 126–311）、`CLS 0`、A01 p50 94ms（数据解析固有，waiver）；`verify 311/311`、`check-version 69/69`、`check-data 0`。
- **取舍**：431–768 失去 TBT 优化（该区间不在验收基线，平板通常更快），换取滚动稳定。

## 2026-12-22 · 字号档位真正生效（P1 功能缺陷修复）

- **缺陷**：设置面板「小 / 标准 / 大」（`data-font`）此前只写 `data-font` 属性与 localStorage，视觉零变化。根因是样式表末段「现代层」把卡片字阶重写成字面量 px（`.card .title` 16 / `.sub`·`.meta` 14 / `.ctool` 14），`--fs-*` 变量到不了卡片。全文件 `[data-font]` 选择器 0 处。
- **修复**：① 定义 `--font-scale` 倍率（md=1 / sm=0.94 / lg=1.06），并覆盖 `--fs-12/14/16/20`（sm 11/13/15/18、lg 13/15/17/22，`--fs-48` 不动）；② 文末追加「字号档位生效」块，用 `calc(16px * var(--font-scale))` 等重写现代层的生效字面量（含紧凑档），md 逐像素等于原值（0 视觉回归）；③ 卡片 `contain-intrinsic-size` 兜底按档位实测补值（≤430 std 329/337、compact 262/268；≤360 std 293/299、compact 234/239），避免屏外卡兜底偏差。
- **实测（390 std）**：首卡标题 16px→16.96px（明显变大）、卡高 358.84→362.7、首卡 top 218→218（不变）、topControl 165（不变）、`scrollWidth 390 = innerWidth`（无横向溢出）；320 lg 卡高 295.44→298.13、无横向溢出、标题仍 2 行（2.8em 封顶，不会折三行）。仅缩放卡片可读文本、不动页头，故布局锚点稳定。
- **断言**：`verify.mjs` 新增 2 条真断言（① 点「大」后 `.card .title` 计算字号变大；② 390「大」档首卡 top 不变且无横向溢出）。项数 311→**313**。
- **门禁**：`verify 313/313`、`check-version 69/69`、`check-data 0`、`check-csp 2/2`（未改内联脚本）。
- **风险**：只缩放卡片文本（标题 / 副标题 / meta / 操作行），未缩放页头 / 结果行 / 详情等，属有界实现；若后续要求全局缩放需另测首卡几何预算。紧凑 × 字号组合的屏外兜底一并按实测补值。
- **后续（极窄屏孤字折行）**：320 lg 下 7 字卡名「新时代魔法少女」会折成「新时代魔法少 / 女」孤字。`@media (max-width:360px)` 内给 `.card .title` 加 `text-wrap: balance`（2 行时均衡 3+3），仅 ≤360 启用、不动 390/1440；标题盒仍受 2.8em 固定高约束，同排卡基线不变（320 lg 同排「＋记录」addTop 均 459，误差 0px；缩小 font-scale 到 1.03 实测仍孤字，故采用 balance）。verify 仍 313/313。

## 2026-12-22 · R8 收尾：结果行「搜索」按钮语义澄清 + content-visibility 定位断言补全

- **T1 按钮歧义**：结果行里 `.resultbar` 内的 `#toSearch`（`position:fixed` 左下浮动，仅 ≤768 显示）可见文字原为「搜索」，与页顶搜索框同屏两个「搜索」互相矛盾。改为 **「↑ 搜索」**（向上箭头表达「回到搜索框」），`aria-label`/`title` 仍是「回到搜索」。`.tosearch` 的 `min-width` 由 `auto` 收到 **44px**，保证触屏命中 ≥44×44；按钮为 `position:fixed` 脱离文档流，不挤占/遮挡同行 `#resultCount`/`#resultbarSort`。未加「滚到顶隐藏」（`scrollY` 阈值方案虽 `fixed` 无 CLS，但收益小、风险留给后续；本轮只改文案最稳）。
- **T2 断言缺口**：≤430 给 `.card` 加的 `content-visibility:auto + contain-intrinsic-size` 此前只靠「20 状态像素 0 diff」验证，无任何功能断言覆盖「屏外卡片 + 搜索命中 + 定位」。`verify.mjs` 在 390 竖屏新增 **3 条真断言**：
  1. **搜索靠后条目后命中首卡回到视口内**：取 240 卡中约 70% 处的靠后卡（初始 `top > innerHeight` 证明在屏外），用其名子串搜索；断言命中数 ≥1、目标在结果、命中首卡 `top∈[-2,innerH)` 且 `height>100`（真实高非占位塌陷）、`scrollY≤50`——杜绝「命中却停在屏外」。
  2. **屏外卡片不破坏列检测**：断言 `.card` 计算样式 `contentVisibility==='auto'` 生效时，首行前 2 张 `top` 相等、第 3 张 `top` 更大（=与 `index.html` 方向键漫游同款的 2 列判定一致）。
  3. **430 断点守卫**：正则/括号栈扫 `styles.css`（去注释），断言所有 `content-visibility:auto` 只落在 `max-width:430`（无 `min-width`）——把断点改回 768 时该项立即红（已在离线用改串样本验证：430→PASS、768→FAIL）。
- **门禁**：`verify` 313→**316/316**、`check-version 69/69`、`check-data 0`、`check-csp 2/2`（未改内联脚本，仅改按钮静态文案）。README/HANDOVER 的 verify 项数同步为 316。

## 代码封板声明（2026-12-24 · B 方案）

- **代码改动冻结**：前端代码与逻辑不再改动；紧急修复须显式解封后修改并跑完整门禁。
- **数据刷新保留**：定时数据刷新继续运行（不 Archive，仍属活跃维护面）；自动提交仅限数据文件与 README/HANDOVER 等统计文案。
- **封板时点 CI**：五仓 CI 全绿（2026-12-24）。
