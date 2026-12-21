# STATUS · galgame-library

- 状态：活跃维护
- 一句话说明：本地优先的 Galgame 浏览与游玩记录 PWA（单文件 `index.html` + `styles.css`，CSP 哈希白名单）。
- 设计 / 验收细节以 `HANDOVER.md`、`AGENTS.md` 为准；本文件只登记状态变更与豁免。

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
