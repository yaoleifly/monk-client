# Alma 对标清单

来源：`https://alma.now/`、`https://alma.now/docs/guide/`、`yetone/alma-releases`、`yetone/alma-plugins`。Alma 主体客户端不是开源仓库；对标时只学习公开文档、release notes、插件生态和产品行为，不复制实现。

## 评分维度

| 维度 | Alma 公开能力 | monk-client 当前 | 差距判断 |
|---|---|---|---|
| 入门 | 本地优先、快速配置 provider、Tool Model 单独配置 | API Key 校验、邮箱登录用途说明、中文示例草稿 | 首次真实配置与发送体验待授权 UI 验收 |
| 聊天 | Markdown、代码高亮、LaTeX、复制、停止、重新生成、编辑/删除消息、上下文用量指示、Cmd/Ctrl+F 线程内搜索、Enter 发送、定时发送消息 | Markdown、复制/删除、编辑重发、代码块复制、代码语法高亮、上下文估算、停止/重新生成、usage、请求隔离与失败恢复、线程内查找（高亮 + 跳转，Unicode 安全）、Enter 发送（中文输入法安全）、Cmd/Ctrl+N | 缺 LaTeX；上下文上限仍是估算；快捷键不可自定义 |
| 工具 | Auto/Manual/All/None 工具选择，文件、shell、web search | 尚无真正 tool loop | 核心大差距 |
| 工作区 | 聊天绑定项目目录，AI 可读写文件 | 手动选目录、手动附文件（按工作区隔离、错误可见）、`@file`/`@folder` 补全与手打路径自动附加、folder 按 token 预算选文件、artifact 可写入 | 已补 folder 基础；缺自动上下文索引、diff 审批、undo、shell |
| Memory | memory-first，跨会话记忆，设置页可配置；v0.4.2384 可用 MCP server 作为 memory source | 手动本地记忆面板：全局/项目、增删改、停用、按 workspace 注入；显式记忆候选需用户确认 | 已补基础可控能力；缺语义检索、语义/批量候选、MCP memory source |
| Skills | 自定义 prompt/workflow 扩展 | 已接 Monk Skill 目录并注入 | 有 Monk 生态优势，缺本地自定义 Skill 管理 |
| MCP | 第三方集成扩展 | 无 | 核心大差距 |
| Artifacts | HTML/React/SVG 侧边预览、全屏、下载复制、Mermaid | 代码块提取、复制、下载、存 workspace、HTML/SVG 离线沙箱预览 + 全屏、离线代码语法高亮 | 缺 React、Mermaid、版本历史 |
| Agent GUI | herdr 上 Claude Code/Codex/pi 会话，needs-you-first，手机端审批 | 无 | 长阶段目标；可优先接 monk-pi/monk-harness |
| 移动端 | iPhone/Android companion，远程配对，E2EE relay | 无 | 后置 |
| 发布 | macOS/Windows/Linux 分发、release 高频迭代 | 仅开发预览 | 需打包、签名、自动更新 |
| 插件 | tool/ui/theme/provider/transform/integration/composite | 无 | 可作为 MCP 后扩展方向 |

## 近期待赶超点（优先级）

1. **消息级操作**：复制/删除/编辑重发/代码块复制/线程内搜索/语法高亮已完成；剩 LaTeX。
2. **真正 workspace copilot**：`@file`/`@folder` 已完成；剩自动上下文索引、diff 审批、undo、命令确认执行。
3. **Memory-first**：本地记忆面板 + 显式候选已完成；剩语义检索/批量候选，不做隐形记忆。
4. **Artifacts 预览**：HTML/SVG 预览已完成；剩 Mermaid、React、版本历史。
5. **Tool loop**：先内置文件/终端/web 工具，再接 MCP；所有危险动作显式确认。
6. ** monk 特色差异化**：Skill 商店、订阅/Opus 用量、monk-pi/harness agent 驾驶舱，做成 Alma 没有的原生优势。

## 2026-12-01 公开来源复核

- Alma 聊天文档确认流式输出、停止、重新生成，以及回答后的编辑/删除、代码块复制和上下文用量提示。本轮修复 Monk 的请求失败恢复、旧事件干扰、SSE 尾帧丢失和流内错误静默问题，消息编辑与上下文提示仍待实现。https://alma.now/docs/guide/chat
- Alma 快速开始包含 provider、Tool Model、聊天模型配置和首次发送流程。本轮新增 Monk 专用中文任务草稿，直接定位现有工作区、Artifacts 和 Skill 面板，并说明邮箱登录和 API Key 各自用途。下一步验收首次配置到发送的完整流程。https://alma.now/docs/guide/quick-start
- Alma v0.4.1407 公开记录了聊天筛选、筛选数量，以及自定义标题保存修复。Monk 已有关键词搜索与重命名，项目分组、等待回复/未读筛选仍有差距。后续需补项目/聊天状态模型及空会话重命名后的首发标题回归。https://github.com/yetone/alma-releases/releases/tag/v0.4.1407
- 最新 v0.4.1412 恢复桌面项目/聊天数量，并增加 Android 项目筛选。Monk 的项目数量与跨端筛选继续排在工作区隔离、消息编辑之后。https://github.com/yetone/alma-releases/releases/tag/v0.4.1412

### 本轮验证

- `npm run test:chat` 8 项通过，覆盖 UTF-8/CRLF 分片、推理与 usage、末尾无换行、`[DONE]` 后断开开放连接、SSE 注释与多行 data、流内错误、损坏 JSON、读取异常。
- `npm run typecheck`、`npm run build` 通过。
- UI 驱动录屏、真实 Key 流式调用、停止/重新生成及 workspace 写入交互待验收。本会话未获得明确 UI 驱动测试授权。

## 2026-12-06 公开来源复核

- Alma Chat 文档（重新核对）：回答后支持 Copy / Edit（编辑消息并重新生成）/ Delete；代码块有复制按钮、可选行号与换行；上下文指示显示当前用量、最大上下文并在接近上限时警告；Cmd/Ctrl+F 线程内搜索。本轮补齐编辑重发、代码块复制和上下文估算提示。Monk 的差异：替换多条后续消息前先确认，估算值包含已启用 Skill 与附件，让用户知道是哪部分在占上下文。仍缺模型真实上限、LaTeX、语法高亮、线程内搜索。https://alma.now/docs/guide/chat
- Alma v0.4.1701（2026-12-06）修复无项目时「新建标签页」列出错误工作区的 agent、设置入口对应错误计算机。说明 Alma 也在处理「上下文属于哪个工作区」的问题。本轮对应修复：Monk 附件绑定所属工作区，切换目录后旧附件不再发送给模型。https://github.com/yetone/alma-releases/releases/tag/v0.4.1701
- Alma v0.4.1702 修复 herdr skill 把示例卡片行误显示为不存在的聊天；v0.4.1703 是移动端小游戏，与桌面工作台无关。Agent 驾驶舱仍是长期差距。https://github.com/yetone/alma-releases/releases/tag/v0.4.1702

### 本轮验证（2026-12-06）

- `npm run test:chat` 13 项通过（新增 5 项：编辑截断、拒绝非法编辑、token 估算、跨工作区附件过滤）。
- `npm run typecheck`、`npm run build` 通过。
- 未做 UI 驱动录屏：本会话没有明确 UI 测试授权，也没有 QA Key。

## 2026-12-07 公开来源复核

- Alma 快捷键文档：Cmd/Ctrl+N 新建会话、Cmd/Ctrl+F 搜索、Enter 发送、Shift+Enter 换行；带修饰键的快捷键在输入框聚焦时也生效；可在 Settings → Keybindings 自定义。本轮对齐默认键位：Enter 发送、Shift+Enter 换行、Cmd/Ctrl+N 新会话、Cmd/Ctrl+F 当前会话查找（输入框聚焦时同样生效）。Monk 的差异：中文输入法组字时按 Enter 只确认候选，不误发；macOS 只认 Cmd、其他平台只认 Ctrl，避免与系统键冲突。仍缺自定义键位。https://alma.now/docs/guide/shortcuts
- Alma Chat 文档：「Use Cmd/Ctrl+F to search within the current thread」。本轮实现查找条：命中文字高亮、当前命中加深并滚动居中、显示「n / m 条消息」、Enter/Shift+Enter 前后跳、Esc 关闭；高亮用 CSS Custom Highlight API，不改写消息 DOM。https://alma.now/docs/guide/chat
- Alma Workspace 设置文档：工作区激活时 AI 可引用目录内文件、路径相对工作区根。本轮实现 `@file`：输入 `@` 弹出当前工作区文件候选（文件名前缀优先），↑↓/Tab/Enter 选择后插入路径并附加文件；手打的 `@路径` 在发送时也会读取并附加，读取失败时不发送并提示原因；未选工作区时引导去选择。仍缺 `@folder` 和按 token 预算自动选文件。https://alma.now/docs/settings/workspace
- Alma v0.4.1801–v0.4.1813（2026-12-07）：浅色主题 `/btw` 侧聊对比度修复、后台会话恢复与重启清理移到 Go 服务、Herdr 设置列出可安装 agent、Go 版 Task 模板。说明 Alma 正在把后台任务/agent 运行时从 Node 主进程拆出去；对 Monk 意味着 Phase 7 agent 驾驶舱应让 monk-pi 会话在独立进程里跑，不阻塞 Electron 主进程。https://github.com/yetone/alma-releases/releases/tag/v0.4.1813 、https://github.com/yetone/alma-releases/releases/tag/v0.4.1806 、https://github.com/yetone/alma-releases/releases/tag/v0.4.1801

### 本轮验证（2026-12-07）

- `npm run test:chat` 21 项通过（新增 4 项：线程查找与循环跳转、Enter/Shift+Enter/输入法组字、Cmd 与 Ctrl 平台区分、`@` 检测/排序/插入/手打路径解析）。
- `npm run typecheck`、`npm run build` 通过。
- 未做 UI 驱动录屏：本会话没有明确 UI 测试授权，也没有 QA Key。

## 2026-12-08 公开来源复核

- Alma Features 总览：「Artifacts & Preview」覆盖 HTML/React 实时预览、Mermaid、SVG、可交互代码。Alma Chat 文档：artifact（HTML、React、SVG）在侧边面板预览，可展开全屏，可下载或复制。本轮实现 HTML / SVG 预览 + 全屏 + 刷新。Monk 的差异：预览页默认离线沙箱（独立协议 + CSP 禁网络、iframe 无同源/弹窗/跳转），工具栏直接告诉用户「不联网、不读 Key/文件」，小白不用猜预览安不安全；新手示例提示模型不要依赖外部 CDN，保证离线能渲染。仍缺 React、Mermaid、版本历史。https://alma.now/docs/features/ 、https://alma.now/docs/guide/chat
- Alma Threads 文档：Cmd/Ctrl+K 快速搜索、置顶、文件夹、归档、按日期分组、导出 JSON/Markdown/PDF、回收站 30 天。Monk 目前只有关键词搜索、重命名、删除；置顶/按日期分组/导出 Markdown 是低成本差距，列入下一轮候选。https://alma.now/docs/guide/threads
- Alma v0.4.1889（2026-12-07）：定时发送聊天消息（例如用量重置时自动发「继续」）。对 Monk 有直接价值：可结合公平用量/订阅重置时间提示，但需先有用量重置时间数据，暂列为差距。https://github.com/yetone/alma-releases/releases/tag/v0.4.1889
- Alma v0.4.1892–v0.4.1896：团队成员连接、Linux Wayland 录屏、远程桌面单窗口共享等，继续把后台能力从 Node 移到 Go 服务；与桌面聊天工作台本轮切片无直接关系。https://github.com/yetone/alma-releases/releases/tag/v0.4.1896

### 本轮验证（2026-12-08）

- `npm run test:chat` 25 项通过（新增 4 项：查找按原文偏移、`@` 引用区分已列出/未列出/普通 @ 词、刷新附件替换旧内容、HTML/SVG 预览文档）。
- `npm run typecheck`、`npm run build` 通过。
- 未做 UI 驱动录屏：本会话没有明确 UI 测试授权，也没有 QA Key；Electron 二进制下载被网络策略拦截，预览协议未在运行时冒烟。

## 2026-12-16 公开来源复核

- Alma Features 总览确认 Memory System 会跨会话记住重要信息，并用语义 embedding 自动检索；v0.4.2384 进一步允许把 memory source 切到已连接 MCP server。本轮 Monk 不做隐形自动记忆，先实现更透明的本地手动记忆：用户显式保存、可编辑/停用/删除，全局与当前项目隔离注入。差异化和小白价值：用户能明确知道模型为什么“记得”，不会悄悄留下不可见记忆；后续再补候选记忆确认和语义检索。https://alma.now/docs/features/ 、https://github.com/yetone/alma-releases/releases/tag/v0.4.2384
- Alma Threads 文档确认会话按日期分组、搜索、Pin、导出 JSON/Markdown/PDF、归档/回收站。本轮补齐 Pin + 最近更新排序和单会话 Markdown 导出。Monk 的差异：导出内容包含 token usage，方便核对成本/上下文；仍缺日期分组、JSON/PDF、归档、回收站、文件夹。https://alma.now/docs/guide/threads
- Alma v0.4.2768（2026-12-16）新增桌面/移动端 agent chat 定时发送，说明 Alma 正强化“等待 agent 时也能排队意图”的驾驶舱体验。Monk 尚无 agent runtime；这不适合用普通聊天硬抄，列入 Phase 7 monk-pi/harness 驾驶舱统一设计。https://github.com/yetone/alma-releases/releases/tag/v0.4.2768

### 本轮验证（2026-12-16）

- `npm run test:chat` 38 项通过（覆盖记忆范围过滤、置顶排序、Markdown 导出、folder 引用与预算选择、记忆候选识别）。
- `npm run typecheck`、`npm run build` 通过。
- 未做 UI 驱动录屏：本轮没有新的明确 UI 测试授权；未调用真实模型或 QA Key。

## 每次自动迭代必须回答

- Alma 有没有这个能力？证据链接是什么？
- 我们这次缩小了哪条差距？
- 有没有做出 Monk 特有的差异化，而不是照抄？
- 小白用户不用读文档能否用起来？
- 是否通过 `npm run typecheck` / `npm run build`，UI 是否有录屏或截图证据？
