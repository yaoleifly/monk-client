import { useEffect, useMemo, useRef, useState } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'

type Role = 'user' | 'assistant'
type Message = { id: string; role: Role; content: string; reasoning?: string; at: number; error?: boolean; usage?: any }
type Chat = { id: string; title: string; model: string; messages: Message[]; updatedAt: number }
type Settings = { hasApiKey: boolean; apiKeyMasked: string; email: string; workspacePath: string; loggedIn: boolean }
type Skill = { slug: string; title: string; summary: string; category: string; installs: number; priceCny: number; files: number }
type ActiveSkill = { slug: string; title: string; text: string }
type Attachment = { path: string; text: string }
type Artifact = { id: string; filename: string; language: string; content: string; messageId: string }

const MODELS = [
  { id: 'monk-coding', name: 'Monk Coding', hint: '写代码 / 工作区' },
  { id: 'monk-fast', name: 'Monk Fast', hint: '极速问答' },
  { id: 'monk', name: 'Monk', hint: '质量优先' },
  { id: 'monk-free', name: 'Monk Free', hint: '备用通道' },
  { id: 'monk-opus', name: 'Monk Opus', hint: '旗舰按量' }
]

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
const fmtTime = (t: number) => new Date(t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })

function uiError(error: unknown) {
  const raw = error instanceof Error ? error.message : String(error)
  const cleaned = raw.replace(/^Error invoking remote method '[^']+': Error:\s*/, '')
  if (!cleaned.trim().startsWith('{')) return cleaned
  try {
    const data = JSON.parse(cleaned)
    return typeof data.error === 'string' ? data.error : data.error?.message || data.message || cleaned
  } catch {
    return cleaned
  }
}

function Markdown({ text }: { text: string }) {
  const html = useMemo(() => {
    const raw = marked.parse(text || '', { async: false }) as string
    return DOMPurify.sanitize(raw)
  }, [text])
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />
}

function extractArtifacts(messages: Message[]): Artifact[] {
  const out: Artifact[] = []
  const ext: Record<string, string> = { javascript: 'js', typescript: 'ts', tsx: 'tsx', jsx: 'jsx', python: 'py', shell: 'sh', bash: 'sh', html: 'html', css: 'css', json: 'json', markdown: 'md', md: 'md', yaml: 'yaml', yml: 'yml' }
  for (const m of messages) {
    if (m.role !== 'assistant' || !m.content) continue
    const re = /```([^\n`]*)\n([\s\S]*?)```/g
    let match: RegExpExecArray | null
    while ((match = re.exec(m.content))) {
      const info = (match[1] || '').trim()
      const content = match[2] || ''
      if (!content.trim()) continue
      const fileHint = info.match(/(?:file|filename|path)=([^\s]+)/i)?.[1] || info.match(/([\w.-]+\/[\w./-]+\.[A-Za-z0-9]+)/)?.[1] || ''
      const lang = (info.split(/\s+/)[0] || 'text').toLowerCase()
      const suffix = ext[lang] || (lang === 'text' ? 'txt' : lang.replace(/[^a-z0-9]/g, '') || 'txt')
      const filename = fileHint ? fileHint.split('/').filter(Boolean).join('/') : `artifact-${out.length + 1}.${suffix}`
      out.push({ id: `${m.id}-${out.length}`, filename, language: lang, content, messageId: m.id })
    }
  }
  return out
}

function emptyChat(): Chat {
  return { id: uid(), title: '新会话', model: 'monk-coding', messages: [], updatedAt: Date.now() }
}

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [chats, setChats] = useState<Chat[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('monk-client-chats') || '[]')
      return Array.isArray(saved) && saved.length ? saved : [emptyChat()]
    } catch {
      return [emptyChat()]
    }
  })
  const [activeChatId, setActiveChatId] = useState(() => chats[0]?.id || '')
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [panel, setPanel] = useState<'account' | 'skills' | 'workspace' | 'artifacts'>('skills')
  const [error, setError] = useState('')

  const [apiKeyDraft, setApiKeyDraft] = useState('')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [authSent, setAuthSent] = useState(false)
  const [authNotice, setAuthNotice] = useState('')
  const [account, setAccount] = useState<any>(null)
  const [usage, setUsage] = useState<any>(null)
  const [opus, setOpus] = useState<any>(null)

  const [catalog, setCatalog] = useState<Skill[]>([])
  const [skillQuery, setSkillQuery] = useState('')
  const [activeSkills, setActiveSkills] = useState<ActiveSkill[]>(() => JSON.parse(localStorage.getItem('monk-client-skills') || '[]'))

  const [workspacePath, setWorkspacePath] = useState('')
  const [tree, setTree] = useState<{ path: string; kind: 'file' | 'dir'; size: number }[]>([])
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [chatQuery, setChatQuery] = useState('')
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')

  const requestChat = useRef<Record<string, string>>({})
  const activeRequest = useRef('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const activeChat = chats.find((c) => c.id === activeChatId) || chats[0]

  useEffect(() => {
    localStorage.setItem('monk-client-chats', JSON.stringify(chats))
  }, [chats])

  useEffect(() => {
    localStorage.setItem('monk-client-skills', JSON.stringify(activeSkills))
  }, [activeSkills])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [activeChat?.messages.length, streaming])

  useEffect(() => {
    const off = window.monk.onChatEvent((payload) => {
      const chatId = requestChat.current[payload.requestId]
      if (!chatId) return
      if (payload.type === 'content') {
        setChats((prev) => prev.map((chat) => chat.id === chatId
          ? { ...chat, messages: chat.messages.map((m, i) => i === chat.messages.length - 1 && m.role === 'assistant' ? { ...m, content: m.content + payload.content } : m), updatedAt: Date.now() }
          : chat))
      }
      if (payload.type === 'reasoning') {
        setChats((prev) => prev.map((chat) => chat.id === chatId
          ? { ...chat, messages: chat.messages.map((m, i) => i === chat.messages.length - 1 && m.role === 'assistant' ? { ...m, reasoning: (m.reasoning || '') + payload.content } : m), updatedAt: Date.now() }
          : chat))
      }
      if (payload.type === 'error') {
        setChats((prev) => prev.map((chat) => chat.id === chatId
          ? { ...chat, messages: chat.messages.map((m, i) => i === chat.messages.length - 1 && m.role === 'assistant' ? { ...m, content: m.content || payload.error, error: true } : m), updatedAt: Date.now() }
          : chat))
        setError(payload.error)
        setStreaming(false)
        activeRequest.current = ''
      }
      if (payload.type === 'usage') {
        setChats((prev) => prev.map((chat) => chat.id === chatId
          ? { ...chat, messages: chat.messages.map((m, i) => i === chat.messages.length - 1 && m.role === 'assistant' ? { ...m, usage: payload.usage } : m), updatedAt: Date.now() }
          : chat))
      }
      if (payload.type === 'done') {
        setStreaming(false)
        activeRequest.current = ''
      }
    })
    return off
  }, [])

  useEffect(() => {
    refreshSettings()
    loadCatalog()
  }, [])

  async function refreshSettings() {
    const s = await window.monk.getSettings()
    setSettings(s)
    setWorkspacePath(s.workspacePath || '')
    if (s.workspacePath) {
      const ws = await window.monk.workspaceTree().catch(() => null)
      if (ws) setTree(ws.tree || [])
    }
    if (s.loggedIn) loadAccount().catch(() => {})
    if (s.hasApiKey) loadOpus().catch(() => {})
  }

  async function saveApiKey() {
    if (!apiKeyDraft.trim()) return
    try {
      const s = await window.monk.setApiKey(apiKeyDraft.trim())
      setSettings(s)
      setApiKeyDraft('')
      setError('')
      loadOpus().catch(() => {})
    } catch (error) {
      setError(uiError(error))
    }
  }

  async function clearApiKey() {
    const s = await window.monk.clearApiKey()
    setSettings(s)
    setOpus(null)
  }

  async function startAuth() {
    setError('')
    setAuthNotice('')
    try {
      await window.monk.authStart(email.trim())
      setAuthSent(true)
      setAuthNotice('验证码已发送，10 分钟内有效。')
    } catch (error) {
      setError(uiError(error))
    }
  }

  async function verifyAuth() {
    setError('')
    setAuthNotice('')
    try {
      await window.monk.authVerify(email.trim(), code.trim())
      setCode('')
      setAuthNotice('登录成功。')
      await refreshSettings()
      await loadAccount()
    } catch (error) {
      setError(uiError(error))
    }
  }

  async function loadAccount() {
    const me = await window.monk.accountMe()
    setAccount(me)
    const tradeNo = me?.subs?.[0]?.tradeNo
    if (tradeNo) setUsage(await window.monk.accountUsage(tradeNo).catch(() => null))
  }

  async function loadOpus() {
    try {
      setOpus(await window.monk.opusKeyInfo())
    } catch (error) {
      setOpus({ error: uiError(error) })
    }
  }

  async function loadCatalog() {
    const data = await window.monk.skillCatalog().catch(() => null)
    setCatalog(data?.skills || [])
  }

  async function toggleSkill(skill: Skill) {
    if (activeSkills.some((s) => s.slug === skill.slug)) {
      setActiveSkills((prev) => prev.filter((s) => s.slug !== skill.slug))
      return
    }
    try {
      const file = await window.monk.skillFile(skill.slug, 'SKILL.md')
      setActiveSkills((prev) => [...prev, { slug: skill.slug, title: skill.title, text: file.text || '' }])
      setError('')
    } catch (error) {
      setError(uiError(error))
    }
  }

  async function chooseWorkspace() {
    const r = await window.monk.chooseWorkspace()
    if (!r.canceled) {
      setWorkspacePath(r.path)
      setTree(r.tree || [])
    }
  }

  async function attachFile(path: string) {
    if (attachments.some((a) => a.path === path)) return
    const file = await window.monk.readWorkspaceFile(path)
    setAttachments((prev) => [...prev, { path, text: file.text }])
  }

  function systemPrompt() {
    const parts = [
      '你是 Monk 桌面客户端里的中文 AI 编程助手。回答直接、具体、可执行；涉及代码时优先给出准确修改，不写空泛套话。',
      '如果用户提供了工作区文件，把它当作当前项目上下文；不要假装读取了未提供的文件。'
    ]
    if (activeSkills.length) {
      parts.push('以下 Skill 已由用户启用。只有当任务匹配 Skill 的使用场景时严格遵循对应 Skill：')
      for (const s of activeSkills) parts.push(`\n--- Skill: ${s.title} (${s.slug}) ---\n${s.text.slice(0, 24000)}`)
    }
    if (workspacePath) parts.push(`当前本地工作区：${workspacePath}`)
    if (attachments.length) {
      parts.push('用户显式附加了这些文件：')
      for (const f of attachments) parts.push(`\n--- File: ${f.path} ---\n${f.text.slice(0, 30000)}`)
    }
    return parts.join('\n')
  }

  async function send() {
    const text = input.trim()
    if (!text || streaming) return
    if (!settings?.hasApiKey) {
      setError('先在右侧「账号」里填入 sk-monk-* API Key')
      setPanel('account')
      return
    }
    setError('')
    const chat = activeChat || emptyChat()
    const userMsg: Message = { id: uid(), role: 'user', content: text, at: Date.now() }
    const assistantMsg: Message = { id: uid(), role: 'assistant', content: '', at: Date.now() }
    const nextMessages = [...chat.messages, userMsg, assistantMsg]
    const nextChat = { ...chat, title: chat.messages.length ? chat.title : text.slice(0, 24), messages: nextMessages, updatedAt: Date.now() }
    setChats((prev) => prev.map((c) => c.id === chat.id ? nextChat : c))
    setInput('')
    setStreaming(true)

    const requestId = uid()
    requestChat.current[requestId] = chat.id
    activeRequest.current = requestId
    const apiMessages = [
      { role: 'system', content: systemPrompt() },
      ...nextMessages.filter((m) => !m.error).slice(0, -1).map((m) => ({ role: m.role, content: m.content }))
    ]
    await window.monk.chat({ requestId, model: chat.model, messages: apiMessages })
  }

  function stop() {
    if (activeRequest.current) window.monk.stopChat(activeRequest.current).catch(() => {})
  }

  async function regenerate() {
    if (!activeChat || streaming) return
    const lastUser = [...activeChat.messages].map((m, i) => ({ m, i })).reverse().find((x) => x.m.role === 'user')?.i
    if (lastUser == null) return
    setError('')
    const base = activeChat.messages.slice(0, lastUser + 1)
    const assistantMsg: Message = { id: uid(), role: 'assistant', content: '', at: Date.now() }
    const nextMessages = [...base, assistantMsg]
    setChats((prev) => prev.map((c) => c.id === activeChat.id ? { ...c, messages: nextMessages, updatedAt: Date.now() } : c))
    setStreaming(true)
    const requestId = uid()
    requestChat.current[requestId] = activeChat.id
    activeRequest.current = requestId
    const apiMessages = [
      { role: 'system', content: systemPrompt() },
      ...base.filter((m) => !m.error).map((m) => ({ role: m.role, content: m.content }))
    ]
    await window.monk.chat({ requestId, model: activeChat.model, messages: apiMessages })
  }

  function newChat() {
    const c = emptyChat()
    setChats((prev) => [c, ...prev])
    setActiveChatId(c.id)
  }

  function renameChat() {
    if (!activeChat) return
    setTitleDraft(activeChat.title || '新会话')
    setEditingTitle(true)
  }

  function saveChatTitle() {
    if (!activeChat) return
    const title = titleDraft.trim()
    if (title) setChats((prev) => prev.map((c) => c.id === activeChat.id ? { ...c, title, updatedAt: Date.now() } : c))
    setEditingTitle(false)
  }

  function deleteChat() {
    if (!activeChat) return
    if (!window.confirm(`删除会话「${activeChat.title || '新会话'}」？本地消息记录会一起删除。`)) return
    const remaining = chats.filter((c) => c.id !== activeChat.id)
    const next = remaining.length ? remaining : [emptyChat()]
    setChats(next)
    setActiveChatId(next[0].id)
  }

  async function copyMessage(m: Message) {
    await navigator.clipboard.writeText(m.content)
  }

  function deleteMessage(id: string) {
    if (!activeChat) return
    setChats((prev) => prev.map((c) => c.id === activeChat.id ? { ...c, messages: c.messages.filter((m) => m.id !== id), updatedAt: Date.now() } : c))
  }

  const filteredChats = chats.filter((chat) => {
    const q = chatQuery.trim().toLowerCase()
    return !q || `${chat.title} ${chat.messages.map((m) => m.content).join(' ')}`.toLowerCase().includes(q)
  })

  const filteredSkills = catalog.filter((s) => {
    const q = skillQuery.trim().toLowerCase()
    return !q || `${s.title} ${s.summary} ${s.slug} ${s.category}`.toLowerCase().includes(q)
  })

  const fileRows = tree.filter((x) => x.kind === 'file').slice(0, 240)
  const artifacts = extractArtifacts(activeChat?.messages || [])

  async function copyArtifact(a: Artifact) {
    await navigator.clipboard.writeText(a.content)
  }

  function downloadArtifact(a: Artifact) {
    const blob = new Blob([a.content], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = a.filename.split('/').pop() || 'artifact.txt'
    link.click()
    URL.revokeObjectURL(url)
  }

  async function saveArtifact(a: Artifact) {
    try {
      await window.monk.writeWorkspaceFile(a.filename, a.content, false)
      setError('')
      const ws = await window.monk.workspaceTree().catch(() => null)
      if (ws) setTree(ws.tree || [])
    } catch (error) {
      setError(uiError(error))
    }
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">M</div>
          <div>
            <div className="brand-name">Monk</div>
            <div className="brand-sub">Desktop AI Client</div>
          </div>
        </div>
        <button className="primary wide" onClick={newChat}>新会话</button>
        <input className="chat-search" value={chatQuery} onChange={(e) => setChatQuery(e.target.value)} placeholder="搜索会话" />
        <div className="chat-list">
          {filteredChats.map((chat) => (
            <button key={chat.id} className={`chat-item ${chat.id === activeChat?.id ? 'active' : ''}`} onClick={() => setActiveChatId(chat.id)}>
              <span>{chat.title || '新会话'}</span>
              <small>{fmtTime(chat.updatedAt)}</small>
            </button>
          ))}
        </div>
        <div className="side-footer">
          <span className={settings?.hasApiKey ? 'dot ok' : 'dot'} />
          {settings?.hasApiKey ? settings.apiKeyMasked : '未配置 API Key'}
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            {editingTitle ? (
              <div className="title-editor">
                <input
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveChatTitle()
                    if (e.key === 'Escape') setEditingTitle(false)
                  }}
                />
                <button onClick={saveChatTitle}>保存</button>
                <button onClick={() => setEditingTitle(false)}>取消</button>
              </div>
            ) : <div className="chat-title">{activeChat?.title || '新会话'}</div>}
            <div className="chat-sub">{activeSkills.length} 个 Skill · {attachments.length} 个文件上下文</div>
          </div>
          <div className="top-actions">
            <button onClick={renameChat}>重命名</button>
            <button onClick={deleteChat}>删除会话</button>
            <button onClick={regenerate} disabled={streaming || !activeChat?.messages.some((m) => m.role === 'user')}>重新生成</button>
            <select value={activeChat?.model || 'monk-coding'} onChange={(e) => activeChat && setChats((prev) => prev.map((c) => c.id === activeChat.id ? { ...c, model: e.target.value } : c))}>
              {MODELS.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.hint}</option>)}
            </select>
          </div>
        </header>

        {error && <div className="error">{error}</div>}

        <div className="messages" ref={scrollRef}>
          {!activeChat?.messages.length && (
            <div className="hero">
              <div className="hero-kicker">Monk Desktop MVP</div>
              <h1>把 Monk API、Skill 和本地工作区放进一个桌面客户端。</h1>
              <p>先配置 API Key，然后可以直接聊天、启用 Skill、选择项目文件作为上下文。</p>
              {!settings?.hasApiKey && <button className="primary" onClick={() => setPanel('account')}>配置 API Key</button>}
            </div>
          )}
          {activeChat?.messages.map((m) => (
            <div key={m.id} className={`message ${m.role} ${m.error ? 'failed' : ''}`}>
              <div className="message-role">{m.role === 'user' ? '你' : 'Monk'}</div>
              {m.reasoning && <details className="reasoning"><summary>推理过程</summary><pre>{m.reasoning}</pre></details>}
              {m.content ? <Markdown text={m.content} /> : m.role === 'assistant' && streaming ? <div className="typing">正在生成…</div> : null}
              {m.usage && <div className="usage-line">tokens {m.usage.total_tokens || Number(m.usage.prompt_tokens || 0) + Number(m.usage.completion_tokens || 0)} · in {m.usage.prompt_tokens || 0} / out {m.usage.completion_tokens || 0}</div>}
              {m.content && (
                <div className="message-actions">
                  <button onClick={() => copyMessage(m)}>复制</button>
                  <button onClick={() => deleteMessage(m.id)}>删除</button>
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="composer">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send()
            }}
            placeholder="输入任务，Cmd/Ctrl + Enter 发送。可以先在右侧启用 Skill 或附加工作区文件。"
          />
          <button className="primary send" onClick={streaming ? stop : send}>{streaming ? '停止' : '发送'}</button>
        </div>
      </main>

      <aside className="panel">
        <div className="tabs">
          <button className={panel === 'skills' ? 'active' : ''} onClick={() => setPanel('skills')}>Skill</button>
          <button className={panel === 'workspace' ? 'active' : ''} onClick={() => setPanel('workspace')}>工作区</button>
          <button className={panel === 'artifacts' ? 'active' : ''} onClick={() => setPanel('artifacts')}>Artifacts</button>
          <button className={panel === 'account' ? 'active' : ''} onClick={() => setPanel('account')}>账号</button>
        </div>

        {panel === 'account' && (
          <div className="panel-body">
            <section className="card">
              <h3>API Key</h3>
              <p className="muted">用于调用 Monk 模型，只保存在本机。</p>
              <div className="row">
                <input value={apiKeyDraft} onChange={(e) => setApiKeyDraft(e.target.value)} placeholder={settings?.hasApiKey ? settings.apiKeyMasked : 'sk-monk-*'} type="password" />
                <button onClick={saveApiKey}>校验并保存</button>
                {settings?.hasApiKey && <button onClick={clearApiKey}>清除</button>}
              </div>
              <p className="muted fine-print">保存前会调用 Monk 校验；Key 在本机优先用系统钥匙串加密，配置文件权限为 0600。</p>
            </section>

            <section className="card">
              <h3>邮箱登录</h3>
              <p className="muted">登录后可查看订阅、用量与钱包。</p>
              <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="下单邮箱" />
              <div className="row">
                <button onClick={startAuth} disabled={!email.includes('@')}>发验证码</button>
                <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="6 位验证码" />
                <button onClick={verifyAuth} disabled={!authSent || code.length !== 6}>登录</button>
              </div>
              {authNotice && <div className="ok-text">{authNotice}</div>}
              {settings?.loggedIn && <div className="ok-text">已登录 {settings.email}</div>}
            </section>

            <section className="card">
              <h3>订阅与用量</h3>
              {account?.subs?.length ? account.subs.map((s: any) => (
                <div className="stat" key={s.tradeNo}>
                  <span>{s.keyMasked}</span>
                  <b>{Math.ceil((s.remainingMs || 0) / 86400000)} 天</b>
                  <small>今日 {s.todayRequests} 次 · ¥{s.todayCost}/{s.dailyLimit}</small>
                </div>
              )) : <p className="muted">登录后显示订阅。</p>}
              {usage && <div className="usage-grid">
                <div><b>{usage.hour?.n || 0}</b><span>1 小时请求</span></div>
                <div><b>{usage.six?.n || 0}</b><span>6 小时请求</span></div>
                <div><b>{Math.round((usage.hour?.pin || 0) / 1000)}k</b><span>1 小时输入</span></div>
              </div>}
            </section>

            <section className="card">
              <h3>Opus 钱包</h3>
              {opus?.error ? <p className="error-text">{opus.error}</p> : opus ? <div className="stat"><span>{opus.hasWallet ? '余额' : '未开通'}</span><b>¥{Number(opus.balance || 0).toFixed(2)}</b><small>今日扣 ¥{Number(opus.todayCharged || 0).toFixed(2)}</small></div> : <p className="muted">配置 Key 后显示。</p>}
              <button onClick={loadOpus} disabled={!settings?.hasApiKey}>刷新钱包</button>
            </section>
          </div>
        )}

        {panel === 'skills' && (
          <div className="panel-body">
            <input value={skillQuery} onChange={(e) => setSkillQuery(e.target.value)} placeholder="搜索 Skill" />
            <div className="active-strip">
              {activeSkills.map((s) => <button key={s.slug} onClick={() => setActiveSkills((prev) => prev.filter((x) => x.slug !== s.slug))}>{s.title} ×</button>)}
            </div>
            {filteredSkills.slice(0, 80).map((skill) => {
              const active = activeSkills.some((s) => s.slug === skill.slug)
              return (
                <div className={`skill ${active ? 'active' : ''}`} key={skill.slug}>
                  <div>
                    <b>{skill.title}</b>
                    <small>{skill.category} · {skill.installs} 安装{skill.priceCny ? ` · ¥${skill.priceCny}` : ''}</small>
                    <p>{skill.summary || skill.slug}</p>
                  </div>
                  <button onClick={() => toggleSkill(skill)}>{active ? '移除' : '启用'}</button>
                </div>
              )
            })}
            {!filteredSkills.length && <p className="muted">没有匹配的 Skill。</p>}
          </div>
        )}

        {panel === 'artifacts' && (
          <div className="panel-body">
            <section className="card">
              <h3>Artifacts</h3>
              <p className="muted">从当前会话的代码块提取。可复制、下载，或保存到当前工作区。</p>
            </section>
            {artifacts.map((a) => (
              <section className="artifact" key={a.id}>
                <div className="artifact-head"><b>{a.filename}</b><small>{a.language} · {a.content.length} chars</small></div>
                <pre>{a.content.slice(0, 1200)}{a.content.length > 1200 ? '\n…' : ''}</pre>
                <div className="row">
                  <button onClick={() => copyArtifact(a)}>复制</button>
                  <button onClick={() => downloadArtifact(a)}>下载</button>
                  <button onClick={() => saveArtifact(a)} disabled={!workspacePath}>存到工作区</button>
                </div>
              </section>
            ))}
            {!artifacts.length && <p className="muted">当前会话还没有代码块 artifact。</p>}
          </div>
        )}

        {panel === 'workspace' && (
          <div className="panel-body">
            <section className="card">
              <h3>本地工作区</h3>
              <p className="muted">{workspacePath || '选择一个项目目录，再把文件喂给当前会话。'}</p>
              <button onClick={chooseWorkspace}>选择目录</button>
            </section>
            <div className="active-strip vertical">
              {attachments.map((f) => <button key={f.path} onClick={() => setAttachments((prev) => prev.filter((x) => x.path !== f.path))}>{f.path} ×</button>)}
            </div>
            <div className="file-list">
              {fileRows.map((f) => (
                <button key={f.path} onClick={() => attachFile(f.path)}>
                  <span>{f.path}</span>
                  <small>{Math.ceil(f.size / 1024)}KB</small>
                </button>
              ))}
            </div>
          </div>
        )}
      </aside>
    </div>
  )
}
