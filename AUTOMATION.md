# monk-client 自动迭代 runbook

这份文件是自动化开发会话的操作契约。每次迭代先读它、`ROADMAP.md` 和 `BENCHMARK.md`。

## 目标

持续把 monk-client 做成体验超过 Alma 的 Monk 原生桌面 AI 工作台。对标 Alma，但不是照抄：优先做 Monk 差异化能力（Skill 商店、订阅/Opus 钱包、monk-pi/monk-harness、中文小白用户开箱即用）。

## 每次运行的固定流程

1. **同步状态**
   - 打开仓库 `yaoleifly/monk-client`。
   - 查看 open PR、CI、review comments；优先修复当前 PR 的 failure/comment，不要绕开。
   - 阅读 `ROADMAP.md` 与 `BENCHMARK.md`。

2. **对标取证**
   - 至少检查一个 Alma 公开来源：`https://alma.now/`、`https://alma.now/docs/guide/`、`github.com/yetone/alma-releases`、`github.com/yetone/alma-plugins`。
   - 不复制 Alma 代码或私有实现；只提炼公开产品行为、交互和 release note。
   - 把新发现写进 `BENCHMARK.md`：Alma 能力、证据链接、monk-client 差距、下一步。

3. **选择本轮范围**
   - 选 1–3 个能在本次会话完成的小切片，不做半截大功能。
   - 优先级：修复bug/UX硬伤 > 小白入门 > workspace copilot > memory > artifacts > tool loop/MCP > agent 驾驶舱 > 分发。
   - 如果当前 PR 已很大，开新分支/新 PR；如果 MVP PR 尚未合并且改动属于同一基础层，可以继续推同一分支。

4. **实现要求**
   - 保持 Electron main/preload/renderer 边界，renderer 不能直接接触密钥或文件系统。
   - API Key/session cookie 必须继续用 safeStorage async API 加密为 `enc:v1:`，settings 权限 `0600`。
   - 文件写入必须在 workspace 内，默认不覆盖；危险操作后续必须有确认/undo。
   - UI 默认中文，错误可见，空状态对小白友好。
   - 不提交 secrets、真实 Key、session cookie、日志或本地数据库。

5. **验证要求**
   - 必跑：`npm run typecheck`、`npm run build`。
   - UI 改动：若本会话有明确测试授权，用 testing agent 录屏回归；否则不要伪造授权，至少说明未做 UI 驱动测试。
   - 不使用不确定归属的真实 Key；没有明确 QA Key 时只做静态/无凭据路径测试。
   - 不触碰 monk.party 生产服务、数据库、monk-server 或价格/结算/Key 管理；如需这些，停下来报告，不自动做。

6. **交付要求**
   - 提交 focused commits 并 push。
   - PR 描述写清楚：对标 Alma 的哪条差距、实现什么、如何验证。
   - 如有截图/录屏，嵌入 PR；不要暴露完整 Key、验证码、cookie。
   - 更新 `ROADMAP.md` 和 `BENCHMARK.md` 的状态。
   - 结尾汇报：完成了什么、证据、下两轮建议。

## 停止条件

出现以下情况不要硬做：
- 需要生产写权限、真实支付、价格/结算变更、用户 Key 管理。
- 需要用户明确授权的危险能力（默认 shell 执行、浏览器登录态、同步隐私数据）。
- Alma 能力无法从公开资料确认，只能靠猜测。
- 改动范围大到本轮无法验证。

## 体验标准

体验要比 Alma 更好意味着：
- 少一步配置、少一个概念、少一次猜测。
- 每个危险动作前知道会发生什么，失败后有下一步。
- 中文用户看到自然、直接、可执行的提示。
- Monk 用户能看到自己的 Skill、订阅、用量、Opus 和 agent，而不是一个通用壳。
