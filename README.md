# Monk Client

Monk 桌面 AI 客户端 MVP：把 Monk API、Skill 库、订阅/Opus 用量和本地工作区上下文放进一个本地优先的桌面应用。

## 当前能力

- Monk API Key 本地保存与 mask 展示
- `monk` / `monk-fast` / `monk-coding` / `monk-free` / `monk-opus` 流式聊天
- Skill 目录浏览、搜索、启用；启用后把 `SKILL.md` 注入当前会话上下文
- 邮箱验证码登录用户中心，查看订阅、公平用量与 Opus 钱包
- 选择本地项目目录，浏览文件并把指定文件加入上下文
- 本地保存会话记录，明暗主题跟随系统

## 技术栈

Electron + electron-vite + React + TypeScript。主进程负责网络请求、Key/登录态存储、本地文件读取；渲染进程只通过 IPC 使用能力。

## 开发

```bash
npm install
npm run dev
```

## 验证

```bash
npm run typecheck
npm run build
```

## 路线图

1. MCP 管理与工具调用
2. 更完整的本地工作区索引、`@file` 引用和 diff/undo
3. Artifacts、记忆、浏览器/联网搜索
4. 打包分发、自动更新与代码签名
5. Agent 驾驶舱：接入 monk-pi / monk-harness 会话
