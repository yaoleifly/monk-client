# Alma 对标清单

来源：`https://alma.now/`、`https://alma.now/docs/guide/`、`yetone/alma-releases`、`yetone/alma-plugins`。Alma 主体客户端不是开源仓库；对标时只学习公开文档、release notes、插件生态和产品行为，不复制实现。

## 评分维度

| 维度 | Alma 公开能力 | monk-client 当前 | 差距判断 |
|---|---|---|---|
| 入门 | 本地优先、快速配置 provider、Tool Model 单独配置 | API Key 校验 + 邮箱登录 | 需继续降低首启配置成本 |
| 聊天 | Markdown、代码高亮、LaTeX、复制、停止、重新生成、编辑/删除消息 | Markdown、停止、重新生成、usage | 缺消息级操作、编辑重发、LaTeX、代码块增强 |
| 工具 | Auto/Manual/All/None 工具选择，文件、shell、web search | 尚无真正 tool loop | 核心大差距 |
| 工作区 | 聊天绑定项目目录，AI 可读写文件 | 手动选目录、手动附文件、artifact 可写入 | 缺自动上下文、diff 审批、undo、shell |
| Memory | memory-first，跨会话记忆，设置页可配置 | 无 | 核心大差距 |
| Skills | 自定义 prompt/workflow 扩展 | 已接 Monk Skill 目录并注入 | 有 Monk 生态优势，缺本地自定义 Skill 管理 |
| MCP | 第三方集成扩展 | 无 | 核心大差距 |
| Artifacts | HTML/React/SVG 侧边预览、全屏、下载复制 | 代码块提取、复制、下载、存 workspace | 缺 HTML/React/SVG 预览、版本、全屏 |
| Agent GUI | herdr 上 Claude Code/Codex/pi 会话，needs-you-first，手机端审批 | 无 | 长阶段目标；可优先接 monk-pi/monk-harness |
| 移动端 | iPhone/Android companion，远程配对，E2EE relay | 无 | 后置 |
| 发布 | macOS/Windows/Linux 分发、release 高频迭代 | 仅开发预览 | 需打包、签名、自动更新 |
| 插件 | tool/ui/theme/provider/transform/integration/composite | 无 | 可作为 MCP 后扩展方向 |

## 近期待赶超点（优先级）

1. **消息级操作**：复制、编辑重发、删除、错误重试；代码块复制和更好的样式。
2. **真正 workspace copilot**：`@file`、上下文索引、diff 审批、undo、命令确认执行。
3. **Memory-first**：本地记忆面板 + 自动候选记忆，不做隐形记忆。
4. **Artifacts 预览**：HTML/SVG/React artifact 侧边预览和版本历史。
5. **Tool loop**：先内置文件/终端/web 工具，再接 MCP；所有危险动作显式确认。
6. ** monk 特色差异化**：Skill 商店、订阅/Opus 用量、monk-pi/harness agent 驾驶舱，做成 Alma 没有的原生优势。

## 每次自动迭代必须回答

- Alma 有没有这个能力？证据链接是什么？
- 我们这次缩小了哪条差距？
- 有没有做出 Monk 特有的差异化，而不是照抄？
- 小白用户不用读文档能否用起来？
- 是否通过 `npm run typecheck` / `npm run build`，UI 是否有录屏或截图证据？
