import { useEffect, useMemo, useRef, useState } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import hljs from 'highlight.js/lib/common'
import 'highlight.js/styles/github-dark.css'
import { CONTEXT_WARN_TOKENS, activeMemories, applyMention, chatToMarkdown, classifyFolderAttachmentOmissions, detectMemoryCandidates, attachmentsForWorkspace, editedHistory, estimateTokens, extractArtifacts, findInThread, isModShortcut, isSendKey, matchRanges, mentionAt, mentionFolderRefs, mentionRefs, mergeAttachments, omitStaleAttachmentPaths, preserveExplicitAttachmentSources, previewDocument, previewKind, rankMentionFiles, selectFolderFiles, sortThreads, stepIndex, type Artifact, type MemoryItem } from './chat-utils'

type Role = 'user' | 'assistant'
type Message = { id: string; role: Role; content: string; reasoning?: string; at: number; error?: boolean; usage?: any }
type Chat = { id: string; title: string; model: string; messages: Message[]; updatedAt: number; pinned?: boolean }
type Settings = { hasApiKey: boolean; apiKeyMasked: string; email: string; workspacePath: string; loggedIn: boolean }
type Skill = { slug: string; title: string; summary: string; category: string; installs: number; priceCny: number; files: number }
type ActiveSkill = { slug: string; title: string; text: string }
type Attachment = { root: string; path: string; text: string; source?: 'manual' | 'mention' | 'folder' }

const MODELS = [
  { id: 'monk-coding', name: 'Monk Coding', hint: '写代码 / 工作区' },
  { id: 'monk-fast', name: 'Monk Fast', hint: '极速问答' },
  { id: 'monk', name: 'Monk', hint: '质量优先' },
  { id: 'monk-free', name: 'Monk Free', hint: '备用通道' },
  { id: 'monk-opus', name: 'Monk Opus', hint: '旗舰按量' }
]

const STARTER_TASKS = [
  {
    title: '读懂项目文件',
    prompt: '请用通俗中文解释我附加的项目文件，说明各文件的作用、关键流程和 3 个值得检查的问题。如果还缺文件，请告诉我需要附加哪些文件。',
    panel: 'workspace'
  },
  {
    title: '制作一个网页',
    prompt: '请为我的个人作品集制作一个简洁的中文网页，包含自我介绍、项目和联系方式。把完整 HTML 和 CSS 放在一个 html 代码块中，不要依赖外部 CDN，方便我在 Artifacts 中预览和下载。',
    panel: 'artifacts'
  },
  {
    title: '拆解一个任务',
    prompt: '请帮我把下面的目标拆成可以执行的小步骤，列出每一步的交付物和验收方法。先问我最重要的 3 个澄清问题。\n\n我的目标是：',
    panel: 'skills'
  }
] as const

const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent)
const MOD = IS_MAC ? 'Cmd' : 'Ctrl'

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


const HLJS_LANGUAGE_ALIASES: Record<string, string> = {
  'c++': 'cpp',
  'c#': 'csharp',
  'objective-c': 'objectivec',
  sh: 'bash',
  shell: 'bash',
  yml: 'yaml',
  md: 'markdown'
}

function highlightCodeBlock(block: HTMLElement, explicitLanguage = '') {
  const classLanguage = [...block.classList].find((name) => name.startsWith('language-'))?.slice('language-'.length) || ''
  const requested = (explicitLanguage || classLanguage).toLowerCase()
  const normalized = Object.prototype.hasOwnProperty.call(HLJS_LANGUAGE_ALIASES, requested) ? HLJS_LANGUAGE_ALIASES[requested] : requested
  const language = normalized && hljs.getLanguage(normalized) ? normalized : ''
  const source = block.innerText ?? block.textContent ?? ''
  const result = language
    ? hljs.highlight(source, { language })
    : requested
      ? hljs.highlight(source, { language: 'plaintext' })
      : hljs.highlightAuto(source)
  block.innerHTML = result.value
  block.className = `hljs${language ? ` language-${language}` : ''}`
}

function Markdown({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const trustedCopyButtons = useRef(new WeakSet<HTMLButtonElement>())
  const html = useMemo(() => {
    const raw = marked.parse(text || '', { async: false }) as string
    return DOMPurify.sanitize(raw)
  }, [text])
  useEffect(() => {
    ref.current?.querySelectorAll('pre').forEach((pre) => {
      pre.querySelectorAll('code').forEach((block) => highlightCodeBlock(block as HTMLElement))
      pre.querySelectorAll('.code-copy').forEach((el) => el.remove())
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'code-copy'
      button.textContent = '复制代码'
      trustedCopyButtons.current.add(button)
      pre.prepend(button)
    })
  }, [html])
  async function onClick(e: React.MouseEvent<HTMLDivElement>) {
    const button = (e.target as HTMLElement).closest('.code-copy') as HTMLButtonElement | null
    if (!button || !trustedCopyButtons.current.has(button)) return
    const code = button.parentElement?.querySelector('code')?.textContent ?? ''
    try {
      await navigator.clipboard.writeText(code)
      button.textContent = '已复制'
    } catch {
      button.textContent = '复制失败'
    }
    window.setTimeout(() => { button.textContent = '复制代码' }, 1500)
  }
  return <div ref={ref} className="markdown" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
}


function ArtifactCode({ content, language }: { content: string; language: string }) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.textContent = content
    el.className = hljs.getLanguage(language) ? `language-${language}` : ''
    highlightCodeBlock(el, language)
  }, [content, language])
  return <pre className="artifact-code"><code ref={ref} /></pre>
}

function persistChats(chats: Chat[]) {
  let next = chats
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      localStorage.setItem('monk-client-chats', JSON.stringify(next))
      return
    } catch {
      if (next.length > 1) next = next.slice(0, -1)
      else if (next[0]?.messages.length > 1) next = [{ ...next[0], messages: next[0].messages.slice(-Math.max(1, Math.floor(next[0].messages.length / 2))) }]
      else if (next[0]?.messages.length === 1) {
        const m = next[0].messages[0]
        if (m.content.length > 20000 || (m.reasoning || '').length > 20000) next = [{ ...next[0], messages: [{ ...m, content: m.content.slice(-20000), reasoning: m.reasoning?.slice(-20000) }] }]
        else next = [{ ...next[0], messages: [] }]
      } else return
    }
  }
}

function writeStoredJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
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
  const [panel, setPanel] = useState<'account' | 'skills' | 'workspace' | 'artifacts' | 'memory'>('skills')
  const [error, setError] = useState('')

  const [apiKeyDraft, setApiKeyDraft] = useState('')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [authSent, setAuthSent] = useState(false)
  const [authNotice, setAuthNotice] = useState('')
  const [account, setAccount] = useState<any>(null)
  const [usage, setUsage] = useState<any>(null)
  const [usageTradeNo, setUsageTradeNo] = useState('')
  const [opus, setOpus] = useState<any>(null)

  const [catalog, setCatalog] = useState<Skill[]>([])
  const [skillQuery, setSkillQuery] = useState('')
  const [activeSkills, setActiveSkills] = useState<ActiveSkill[]>(() => JSON.parse(localStorage.getItem('monk-client-skills') || '[]'))

  const [memories, setMemories] = useState<MemoryItem[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('monk-client-memories') || '[]')
      return Array.isArray(saved) ? saved : []
    } catch {
      return []
    }
  })
  const [memoryDraft, setMemoryDraft] = useState('')
  const [memoryScope, setMemoryScope] = useState<'global' | 'project'>('global')
  const [memoryCandidate, setMemoryCandidate] = useState<{ text: string; root: string } | null>(null)
  const [editingMemoryId, setEditingMemoryId] = useState('')

  const [workspacePath, setWorkspacePath] = useState('')
  const [tree, setTree] = useState<{ path: string; kind: 'file' | 'dir'; size: number }[]>([])
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [chatQuery, setChatQuery] = useState('')
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [attachingPath, setAttachingPath] = useState('')
  const [workspaceNotice, setWorkspaceNotice] = useState('')
  const [contextNotice, setContextNotice] = useState('')
  const [editingMessageId, setEditingMessageId] = useState('')
  const [editDraft, setEditDraft] = useState('')
  const [preview, setPreview] = useState<{ id: string; url: string } | null>(null)
  const [previewFull, setPreviewFull] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchIndex, setSearchIndex] = useState(-1)
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)

  const activeRequest = useRef<{ requestId: string; chatId: string; messageId: string; fallback?: Message[]; fallbackStart?: number } | null>(null)
  const editingChatId = useRef('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const activeChat = chats.find((c) => c.id === activeChatId) || chats[0]
  const streamingHere = streaming && activeRequest.current?.chatId === activeChat?.id
  const currentAttachments = attachmentsForWorkspace(attachments, workspacePath)

  useEffect(() => {
    persistChats(chats)
  }, [chats])

  useEffect(() => {
    if (!writeStoredJson('monk-client-skills', activeSkills)) setError('本地存储空间不足，Skill 启用状态可能不会保留到下次启动。')
  }, [activeSkills])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [activeChat?.messages.length, streaming])

  useEffect(() => {
    return window.monk.onChatEvent(handleChatEvent)
  }, [])

  const shortcutActions = useRef({ newChat: () => {}, openSearch: () => {}, escape: () => {} })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isModShortcut(e, 'n', IS_MAC)) {
        e.preventDefault()
        shortcutActions.current.newChat()
      } else if (isModShortcut(e, 'f', IS_MAC)) {
        e.preventDefault()
        shortcutActions.current.openSearch()
      } else if (e.key === 'Escape') {
        shortcutActions.current.escape()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const searchMatches = searchOpen ? findInThread(activeChat?.messages || [], searchQuery) : []
  const currentMatchId = searchMatches[searchIndex] || ''

  useEffect(() => {
    setSearchIndex(searchMatches.length ? 0 : -1)
  }, [searchQuery, activeChat?.id])

  useEffect(() => {
    const registry = (CSS as any).highlights
    const HighlightCtor = (window as any).Highlight
    if (!registry || !HighlightCtor) return
    registry.delete('thread-search')
    registry.delete('thread-search-current')
    const root = scrollRef.current
    if (!searchOpen || !searchQuery.trim() || !root) return
    const all: Range[] = []
    const current: Range[] = []
    for (const messageEl of Array.from(root.querySelectorAll('[data-mid]'))) {
      const searchRoot = messageEl.querySelector('.markdown') || messageEl
      const walker = document.createTreeWalker(searchRoot, NodeFilter.SHOW_TEXT)
      const nodes: Text[] = []
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement
        if (!el || el.closest('.code-copy, .message-actions, .message-role, textarea')) continue
        if (node.textContent) nodes.push(node as Text)
      }
      const lengths = nodes.map((node) => node.data.length)
      const combined = nodes.map((node) => node.data).join('')
      const pointAt = (offset: number) => {
        let position = 0
        for (let i = 0; i < nodes.length; i++) {
          if (offset <= position + lengths[i]) return { node: nodes[i], offset: offset - position }
          position += lengths[i]
        }
        const last = nodes[nodes.length - 1]
        return last ? { node: last, offset: last.data.length } : null
      }
      const inCurrent = !!currentMatchId && messageEl.getAttribute('data-mid') === currentMatchId
      for (const hit of matchRanges(combined, searchQuery)) {
        const start = pointAt(hit.start)
        const end = pointAt(hit.end)
        if (!start || !end) continue
        const range = new Range()
        range.setStart(start.node, start.offset)
        range.setEnd(end.node, end.offset)
        ;(inCurrent ? current : all).push(range)
      }
    }
    registry.set('thread-search', new HighlightCtor(...all))
    registry.set('thread-search-current', new HighlightCtor(...current))
    return () => {
      registry.delete('thread-search')
      registry.delete('thread-search-current')
    }
  }, [searchOpen, searchQuery, currentMatchId, activeChat?.messages])

  useEffect(() => {
    if (!currentMatchId) return
    scrollRef.current?.querySelector(`[data-mid="${CSS.escape(currentMatchId)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [currentMatchId])

  function handleChatEvent(payload: any) {
    const request = activeRequest.current
    if (!request || request.requestId !== payload.requestId) return
    if (payload.type !== 'done') {
      setChats((prev) => prev.map((chat) => {
        if (chat.id !== request.chatId) return chat
        if (payload.type === 'error' && request.fallback) {
          const placeholderIndex = chat.messages.findIndex((message) => message.id === request.messageId)
          if (placeholderIndex < 0) return chat
          const start = Math.min(request.fallbackStart ?? placeholderIndex, placeholderIndex)
          return {
            ...chat,
            messages: [...chat.messages.slice(0, start), ...request.fallback, ...chat.messages.slice(placeholderIndex + 1)],
            updatedAt: Date.now()
          }
        }
        return {
          ...chat,
          messages: chat.messages.map((message) => {
            if (message.id !== request.messageId) return message
            switch (payload.type) {
              case 'content': return { ...message, content: message.content + payload.content }
              case 'reasoning': return { ...message, reasoning: (message.reasoning || '') + payload.content }
              case 'usage': return { ...message, usage: payload.usage }
              case 'error': return { ...message, content: message.content || payload.error, error: true }
              default: return message
            }
          }),
          updatedAt: Date.now()
        }
      }))
    }
    if (payload.type === 'error') setError(payload.error)
    if (payload.type === 'done' || payload.type === 'error') {
      activeRequest.current = null
      setStreaming(false)
    }
  }

  useEffect(() => {
    refreshSettings()
    loadCatalog()
  }, [])

  async function refreshSettings() {
    const s = await window.monk.getSettings()
    setSettings(s)
    setWorkspacePath(s.workspacePath || '')
    if (s.workspacePath) {
      try {
        const ws = await window.monk.workspaceTree()
        setTree(ws.tree || [])
      } catch (error) {
        setWorkspaceNotice(`工作区读取失败：${uiError(error)}。可以重新选择目录。`)
      }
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
    setUsageTradeNo(tradeNo || '')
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
    try {
      const r = await window.monk.chooseWorkspace()
      if (r.canceled) return
      const dropped = attachments.filter((a) => a.root !== r.path).length
      setAttachments((prev) => attachmentsForWorkspace(prev, r.path))
      setWorkspacePath(r.path)
      setTree(r.tree || [])
      setWorkspaceNotice(dropped ? `已切换工作区，移除了 ${dropped} 个旧工作区的附件，避免把别的项目内容发给模型。` : '')
    } catch (error) {
      setWorkspaceNotice(`选择工作区失败：${uiError(error)}`)
    }
  }

  async function attachFile(path: string) {
    const root = workspacePath
    if (!root || attachingPath || attachments.some((a) => a.root === root && a.path === path)) return
    setAttachingPath(path)
    setWorkspaceNotice('')
    try {
      const file = await window.monk.readWorkspaceFile(path)
      setAttachments((prev) => prev.some((a) => a.root === root && a.path === path) ? prev : [...prev, { root, path, text: file.text, source: 'manual' }])
    } catch (error) {
      setWorkspaceNotice(`无法附加 ${path}：${uiError(error)}`)
    } finally {
      setAttachingPath('')
    }
  }

  async function attachMentioned(text: string) {
    const root = workspacePath
    const empty = { ok: true, added: [] as Attachment[], missing: [] as string[], omit: [] as string[] }
    if (!root) return empty
    let scanRows = tree
    if (text.includes('@')) {
      try {
        const fresh = await window.monk.workspaceTree()
        scanRows = fresh.tree || []
        setTree(scanRows)
      } catch (error) {
        setError(`无法刷新工作区文件列表：${uiError(error)}。为避免发送过期上下文，这次没有发送。`)
        return { ...empty, ok: false }
      }
    }
    const fileRows = scanRows.filter((x) => x.kind === 'file')
    const refs = mentionRefs(text, fileRows.map((x) => x.path), {
      dirs: scanRows.filter((x) => x.kind === 'dir').map((x) => x.path),
      files: attachments.filter((a) => a.root === root).map((a) => a.path)
    })
    const folderRefs = mentionFolderRefs(text, scanRows.filter((x) => x.kind === 'dir').map((x) => x.path), [...fileRows.map((x) => x.path), ...attachments.filter((a) => a.root === root).map((a) => a.path)])
    const added: Attachment[] = []
    const notes: string[] = []
    const folderOmit: string[] = []
    for (const path of refs.listed) {
      try {
        const file = await window.monk.readWorkspaceFile(path)
        added.push({ root, path, text: file.text, source: 'mention' })
      } catch (error) {
        setError(`无法读取 @${path}：${uiError(error)}。可以删掉这个引用或在「工作区」重新选择目录。`)
        return { ...empty, ok: false }
      }
    }
    for (const folder of folderRefs.listed) {
      const selected = selectFolderFiles(fileRows, folder)
      const successful: string[] = []
      const unreadablePaths: string[] = []
      let attached = 0
      let unreadable = 0
      let overBudget = 0
      let chars = 0
      for (const row of selected.selected) {
        try {
          const file = await window.monk.readWorkspaceFile(row.path)
          if (chars + file.text.length > 24_000) {
            overBudget++
            continue
          }
          added.push({ root, path: row.path, text: file.text, source: 'folder' })
          successful.push(row.path)
          chars += file.text.length
          attached++
        } catch {
          unreadable++
          unreadablePaths.push(row.path)
        }
      }
      const prefix = `${folder.replace(/^\/+|\/+$/g, '')}/`
      const omissions = classifyFolderAttachmentOmissions(
        attachments.filter((a) => a.root === root),
        fileRows.map((x) => x.path),
        successful,
        unreadablePaths,
        prefix
      )
      for (const path of omissions.stale) {
        const existing = attachments.find((a) => a.root === root && a.path === path)
        if (!existing) continue
        try {
          const file = await window.monk.readWorkspaceFile(path)
          added.push({ root, path, text: file.text, source: existing.source })
        } catch {
          // Truly missing or unreadable files stay in omissions.stale.
        }
      }
      folderOmit.push(...omissions.stale, ...omissions.managed)
      const skipped = selected.skipped.length + unreadable + overBudget
      notes.push(selected.total ? `@${folder}/ 按预算附加 ${attached}/${selected.total} 个文件${skipped ? `，跳过 ${skipped} 个` : ''}` : `@${folder}/ 没有可附加文件`)
    }
    const missing: string[] = []
    for (const path of refs.unlisted) {
      try {
        const file = await window.monk.readWorkspaceFile(path)
        added.push({ root, path, text: file.text, source: 'mention' })
      } catch {
        missing.push(path)
      }
    }
    missing.push(...folderRefs.unlisted.map((p) => `${p}/`))
    if (missing.length && !window.confirm(`工作区里找不到 ${missing.map((p) => `@${p}`).join('、')}，这些引用不会附加内容。仍然发送？`)) {
      return { ...empty, ok: false }
    }
    const omit = omitStaleAttachmentPaths(missing, folderOmit, added)
    if (omit.length) setAttachments((prev) => prev.filter((a) => a.root !== root || !omit.includes(a.path)))
    if (added.length) setAttachments((prev) => mergeAttachments(prev, preserveExplicitAttachmentSources(added, prev)))
    setContextNotice(notes.join('；'))
    return { ok: true, added, missing, omit }
  }

  function commitMemories(next: MemoryItem[]) {
    if (!writeStoredJson('monk-client-memories', next)) {
      setError('本地存储空间不足，记忆没有保存。可先删除旧会话或导出后清理。')
      return false
    }
    setMemories(next)
    return true
  }

  function saveMemory() {
    const text = memoryDraft.trim()
    if (!text) return
    const next = editingMemoryId
      ? memories.map((m) => m.id === editingMemoryId ? { ...m, text, updatedAt: Date.now() } : m)
      : [{ id: uid(), scope: memoryScope === 'project' && workspacePath ? 'project' as const : 'global' as const, root: memoryScope === 'project' && workspacePath ? workspacePath : '', text, enabled: true, updatedAt: Date.now() }, ...memories]
    if (!commitMemories(next)) return
    setMemoryDraft('')
    setEditingMemoryId('')
  }

  function editMemory(item: MemoryItem) {
    setEditingMemoryId(item.id)
    setMemoryDraft(item.text)
    setMemoryScope(item.scope)
  }

  function toggleMemory(item: MemoryItem) {
    commitMemories(memories.map((m) => m.id === item.id ? { ...m, enabled: !m.enabled, updatedAt: Date.now() } : m))
  }

  function deleteMemory(item: MemoryItem) {
    if (!window.confirm('删除这条记忆？之后的对话不会再使用。')) return
    if (!commitMemories(memories.filter((m) => m.id !== item.id))) return
    if (editingMemoryId === item.id) {
      setEditingMemoryId('')
      setMemoryDraft('')
    }
  }

  function saveMemoryCandidate(scope: 'global' | 'project') {
    const candidate = memoryCandidate
    const text = candidate?.text.trim()
    if (!candidate || !text) return
    const project = scope === 'project' && candidate.root
    if (!commitMemories([{ id: uid(), scope: project ? 'project' : 'global', root: project ? candidate.root : '', text, enabled: true, updatedAt: Date.now() }, ...memories])) return
    setMemoryCandidate(null)
    setContextNotice(`已保存${project ? '当前项目' : '全局'}记忆；可在「记忆」面板编辑或删除。`)
  }

  function systemPrompt(extra: Attachment[] = [], omitPaths: string[] = []) {
    const omit = new Set(omitPaths)
    const files = mergeAttachments(currentAttachments.filter((a) => !omit.has(a.path)), extra.filter((a) => a.root === workspacePath && !omit.has(a.path)))
    const parts = [
      '你是 Monk 桌面客户端里的中文 AI 编程助手。回答直接、具体、可执行；涉及代码时优先给出准确修改，不写空泛套话。',
      '如果用户提供了工作区文件，把它当作当前项目上下文；不要假装读取了未提供的文件。'
    ]
    const memoryItems = activeMemories(memories, workspacePath)
    if (memoryItems.length) {
      parts.push('以下是用户明确保存的本地记忆。把它们当作用户偏好或项目事实，但不要假装记住未列出的信息：')
      for (const m of memoryItems.slice(0, 20)) parts.push(`- [${m.scope === 'global' ? '全局' : '项目'}] ${m.text.slice(0, 1000)}`)
    }
    if (activeSkills.length) {
      parts.push('以下 Skill 已由用户启用。只有当任务匹配 Skill 的使用场景时严格遵循对应 Skill：')
      for (const s of activeSkills) parts.push(`\n--- Skill: ${s.title} (${s.slug}) ---\n${s.text.slice(0, 24000)}`)
    }
    if (workspacePath) parts.push(`当前本地工作区：${workspacePath}`)
    if (files.length) {
      parts.push('用户显式附加了这些文件：')
      for (const f of files) parts.push(`\n--- File: ${f.path} ---\n${f.text.slice(0, 30000)}`)
    }
    return parts.join('\n')
  }

  async function send() {
    const text = input.trim()
    if (!text || activeRequest.current || !requireApiKey()) return
    const mentioned = await attachMentioned(text)
    if (!mentioned.ok || activeRequest.current) return
    const chat = activeChat || emptyChat()
    const userMsg: Message = { id: uid(), role: 'user', content: text, at: Date.now() }
    setInput('')
    setMention(null)
    const title = chat.messages.length || (chat.title && chat.title !== '新会话') ? chat.title : text.slice(0, 24)
    const candidate = detectMemoryCandidates(text)[0]
    if (candidate) setMemoryCandidate({ text: candidate, root: workspacePath })
    await generate({ ...chat, title }, [...chat.messages, userMsg], undefined, undefined, mentioned.added, mentioned.omit)
  }

  function requireApiKey() {
    if (!settings?.hasApiKey) {
      setError('先在右侧「账号」里填入 sk-monk-* API Key')
      setPanel('account')
      return false
    }
    return true
  }

  async function generate(chat: Chat, base: Message[], fallback?: Message[], fallbackStart?: number, extraAttachments: Attachment[] = [], omitAttachments: string[] = []) {
    setError('')
    const assistantMsg: Message = { id: uid(), role: 'assistant', content: '', at: Date.now() }
    const nextChat = { ...chat, messages: [...base, assistantMsg], updatedAt: Date.now() }
    const requestId = uid()
    activeRequest.current = { requestId, chatId: chat.id, messageId: assistantMsg.id, fallback, fallbackStart }
    setChats((prev) => prev.map((c) => c.id === chat.id ? nextChat : c))
    setStreaming(true)
    try {
      const apiMessages = [
        { role: 'system', content: systemPrompt(extraAttachments, omitAttachments) },
        ...base.filter((m) => !m.error).map((m) => ({ role: m.role, content: m.content }))
      ]
      await window.monk.chat({ requestId, model: chat.model, messages: apiMessages })
    } catch (error) {
      handleChatEvent({ requestId, type: 'error', error: uiError(error) })
    } finally {
      handleChatEvent({ requestId, type: 'done' })
    }
  }

  function startEditMessage(m: Message) {
    if (activeRequest.current) return
    setEditingMessageId(m.id)
    setEditDraft(m.content)
  }

  async function resendEdited() {
    if (!activeChat || activeRequest.current || !requireApiKey()) return
    const result = editedHistory(activeChat.messages, editingMessageId, editDraft)
    if (!result) return
    if (result.replaced > 1 && !window.confirm(`重新生成会替换这条消息之后的 ${result.replaced} 条消息，继续？`)) return
    const mentioned = await attachMentioned(result.base[result.base.length - 1].content)
    if (!mentioned.ok || activeRequest.current) return
    setEditingMessageId('')
    setEditDraft('')
    await generate(activeChat, result.base, result.rollback, result.base.length - 1, mentioned.added, mentioned.omit)
  }

  function stop() {
    const request = activeRequest.current
    if (request) window.monk.stopChat(request.requestId).catch((error) => setError(uiError(error)))
  }

  async function regenerate() {
    if (!activeChat || activeRequest.current || !requireApiKey()) return
    const lastUser = [...activeChat.messages].map((m, i) => ({ m, i })).reverse().find((x) => x.m.role === 'user')?.i
    if (lastUser == null) return
    const base = activeChat.messages.slice(0, lastUser + 1)
    const previousReply = activeChat.messages[lastUser + 1]
    await generate(activeChat, base, previousReply ? [previousReply] : undefined)
  }

  function newChat() {
    const c = emptyChat()
    setChats((prev) => [c, ...prev])
    setActiveChatId(c.id)
  }

  function openSearch() {
    setSearchOpen(true)
    window.setTimeout(() => searchRef.current?.select(), 0)
  }

  function closeSearch() {
    setSearchOpen(false)
    setSearchQuery('')
    composerRef.current?.focus()
  }

  function stepSearch(delta: 1 | -1) {
    setSearchIndex((i) => stepIndex(i, searchMatches.length, delta))
  }

  shortcutActions.current = { newChat, openSearch, escape: () => { if (previewFull) setPreviewFull(false) } }

  function updateMention(text: string, caret: number) {
    const next = mentionAt(text, caret)
    setMention(next)
    setMentionIndex(0)
  }

  function pickMention(path: string) {
    const el = composerRef.current
    if (!mention || !el) return
    const result = applyMention(input, mention.start, el.selectionStart ?? input.length, path)
    setInput(result.text)
    setMention(null)
    if (!path.endsWith('/')) attachFile(path)
    window.setTimeout(() => {
      el.focus()
      el.setSelectionRange(result.caret, result.caret)
    }, 0)
  }

  function onComposerKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    const native = e.nativeEvent
    if (mention && !native.isComposing) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setMention(null)
        return
      }
      if (mentionOptions.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault()
        setMentionIndex((i) => stepIndex(i, mentionOptions.length, e.key === 'ArrowDown' ? 1 : -1))
        return
      }
      if (mentionOptions.length && (e.key === 'Tab' || isSendKey(native))) {
        e.preventDefault()
        pickMention(mentionOptions[Math.min(mentionIndex, mentionOptions.length - 1)])
        return
      }
    }
    if (isSendKey(native)) {
      e.preventDefault()
      if (!streaming) send()
    }
  }

  function renameChat() {
    if (!activeChat) return
    editingChatId.current = activeChat.id
    setTitleDraft(activeChat.title || '新会话')
    setEditingTitle(true)
  }

  function saveChatTitle() {
    const chatId = editingChatId.current
    const title = titleDraft.trim()
    if (chatId && title) setChats((prev) => prev.map((c) => c.id === chatId ? { ...c, title, updatedAt: Date.now() } : c))
    editingChatId.current = ''
    setEditingTitle(false)
  }

  function togglePinChat() {
    if (!activeChat) return
    setChats((prev) => prev.map((c) => c.id === activeChat.id ? { ...c, pinned: !c.pinned } : c))
  }

  function exportChatMarkdown() {
    if (!activeChat) return
    const blob = new Blob([chatToMarkdown(activeChat)], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${(activeChat.title || '新会话').replace(/[\/:*?"<>|]/g, '-').slice(0, 60) || 'monk-chat'}.md`
    link.click()
    URL.revokeObjectURL(url)
  }

  function deleteChat() {
    if (!activeChat || streamingHere) return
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
    if (!activeChat || streamingHere) return
    setChats((prev) => prev.map((c) => c.id === activeChat.id ? { ...c, messages: c.messages.filter((m) => m.id !== id), updatedAt: Date.now() } : c))
  }

  const filteredChats = sortThreads(chats.filter((chat) => {
    const q = chatQuery.trim().toLowerCase()
    return !q || `${chat.title} ${chat.messages.map((m) => m.content).join(' ')}`.toLowerCase().includes(q)
  }))

  const filteredSkills = catalog.filter((s) => {
    const q = skillQuery.trim().toLowerCase()
    return !q || `${s.title} ${s.summary} ${s.slug} ${s.category}`.toLowerCase().includes(q)
  })

  const contextTokens = estimateTokens(systemPrompt()) + (activeChat?.messages || []).reduce((n, m) => n + estimateTokens(m.content), 0) + estimateTokens(input)

  const fileRows = tree.filter((x) => x.kind === 'file').slice(0, 240)
  const mentionOptions = mention ? rankMentionFiles([
    ...tree.filter((x) => x.kind === 'dir').map((x) => `${x.path}/`),
    ...tree.filter((x) => x.kind === 'file').map((x) => x.path)
  ], mention.query) : []
  const artifacts = extractArtifacts(activeChat?.messages || [], { includeUnclosed: !streamingHere })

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

  async function openPreview(a: Artifact) {
    try {
      const url = await window.monk.previewArtifact(previewDocument(a))
      setPreview({ id: a.id, url })
      setError('')
    } catch (error) {
      setError(`无法预览 ${a.filename}：${uiError(error)}`)
    }
  }

  function closePreview() {
    setPreview(null)
    setPreviewFull(false)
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
              <small>{chat.pinned ? '置顶 · ' : ''}{fmtTime(chat.updatedAt)}</small>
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
            <div className="chat-sub">{activeSkills.length} 个 Skill · {activeMemories(memories, workspacePath).length} 条记忆 · {currentAttachments.length} 个文件上下文</div>
          </div>
          <div className="top-actions">
            <button onClick={renameChat}>重命名</button>
            <button onClick={togglePinChat}>{activeChat?.pinned ? '取消置顶' : '置顶'}</button>
            <button onClick={exportChatMarkdown} disabled={!activeChat?.messages.length}>导出</button>
            <button onClick={deleteChat} disabled={streamingHere}>删除会话</button>
            <button onClick={regenerate} disabled={streaming || !activeChat?.messages.some((m) => m.role === 'user')}>重新生成</button>
            <select value={activeChat?.model || 'monk-coding'} onChange={(e) => activeChat && setChats((prev) => prev.map((c) => c.id === activeChat.id ? { ...c, model: e.target.value } : c))}>
              {MODELS.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.hint}</option>)}
            </select>
          </div>
        </header>

        {error && <div className="error">{error}</div>}
        {contextNotice && <div className="generation-notice" role="status">{contextNotice}<button onClick={() => setContextNotice('')}>知道了</button></div>}
        {memoryCandidate && (
          <div className="generation-notice memory-candidate" role="status">
            <span>发现可保存的记忆：{memoryCandidate.text}</span>
            <button onClick={() => saveMemoryCandidate('global')}>存为全局</button>
            <button onClick={() => saveMemoryCandidate('project')} disabled={!memoryCandidate.root}>存为项目</button>
            <button onClick={() => setMemoryCandidate(null)}>忽略</button>
          </div>
        )}
        {streaming && !streamingHere && (
          <div className="generation-notice" role="status">
            另一个会话正在生成，完成后可继续发送。
            <button onClick={() => activeRequest.current && setActiveChatId(activeRequest.current.chatId)}>查看会话</button>
          </div>
        )}

        {searchOpen && (
          <div className="thread-search" role="search">
            <input
              ref={searchRef}
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') closeSearch()
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  stepSearch(e.shiftKey ? -1 : 1)
                }
              }}
              placeholder="在当前会话中查找"
            />
            <span className="muted" aria-live="polite">
              {searchQuery.trim() ? (searchMatches.length ? `${searchIndex + 1} / ${searchMatches.length} 条消息` : '没有匹配') : `Enter 下一个 · Shift+Enter 上一个`}
            </span>
            <button onClick={() => stepSearch(-1)} disabled={!searchMatches.length} aria-label="上一个">↑</button>
            <button onClick={() => stepSearch(1)} disabled={!searchMatches.length} aria-label="下一个">↓</button>
            <button onClick={closeSearch} aria-label="关闭查找">×</button>
          </div>
        )}

        <div className="messages" ref={scrollRef}>
          {!activeChat?.messages.length && (
            <div className="hero">
              <h1>从一个问题或项目开始</h1>
              <p>{settings?.hasApiKey
                ? 'API Key 已就绪。在下方输入任务，或选择一个示例开始。'
                : '先在「账号」中校验并保存 Monk API Key，再发送你的第一个任务。'}</p>
              {!settings?.hasApiKey && <button className="primary" onClick={() => setPanel('account')}>配置 API Key</button>}
              <div className="starter-tasks">
                {STARTER_TASKS.map((task) => (
                  <button key={task.title} onClick={() => {
                    setInput(task.prompt)
                    setPanel(task.panel)
                    composerRef.current?.focus()
                  }}>{task.title}</button>
                ))}
              </div>
              <p className="fine-print">选择示例会填入草稿，可编辑后发送。项目文件可在「工作区」中选择并附加。</p>
            </div>
          )}
          {activeChat?.messages.map((m) => (
            <div key={m.id} data-mid={m.id} className={`message ${m.role} ${m.error ? 'failed' : ''} ${m.id === currentMatchId ? 'search-current' : ''}`}>
              <div className="message-role">{m.role === 'user' ? '你' : 'Monk'}</div>
              {m.reasoning && <details className="reasoning"><summary>推理过程</summary><pre>{m.reasoning}</pre></details>}
              {editingMessageId === m.id ? (
                <div className="message-editor">
                  <textarea
                    autoFocus
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) resendEdited()
                      if (e.key === 'Escape') setEditingMessageId('')
                    }}
                  />
                  <div className="row">
                    <button className="primary" onClick={resendEdited} disabled={!editDraft.trim() || streaming}>保存并重新生成</button>
                    <button onClick={() => setEditingMessageId('')}>取消</button>
                    <small className="muted">之后的回答会被新回答替换</small>
                  </div>
                </div>
              ) : m.content ? <Markdown text={m.content} /> : m.id === activeRequest.current?.messageId ? <div className="typing">正在生成…</div> : null}
              {m.usage && <div className="usage-line">tokens {m.usage.total_tokens || Number(m.usage.prompt_tokens || 0) + Number(m.usage.completion_tokens || 0)} · in {m.usage.prompt_tokens || 0} / out {m.usage.completion_tokens || 0}</div>}
              {editingMessageId !== m.id && (m.content || m.id !== activeRequest.current?.messageId) && (
                <div className="message-actions">
                  {m.content && <button onClick={() => copyMessage(m)}>复制</button>}
                  {m.role === 'user' && <button onClick={() => startEditMessage(m)} disabled={streaming}>编辑</button>}
                  <button onClick={() => deleteMessage(m.id)} disabled={streamingHere}>删除</button>
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="composer">
          {mention && (
            <div className="mention-menu" role="listbox" aria-label="引用工作区文件或文件夹">
              {!workspacePath ? (
                <button onMouseDown={(e) => e.preventDefault()} onClick={() => { setMention(null); setPanel('workspace') }}>先在「工作区」选择项目目录，才能用 @ 引用文件或文件夹</button>
              ) : mentionOptions.length ? mentionOptions.map((path, i) => (
                <button
                  key={path}
                  role="option"
                  aria-selected={i === mentionIndex}
                  className={i === mentionIndex ? 'active' : ''}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pickMention(path)}
                >
                  <span>{path.replace(/\/$/, '').split('/').pop()}</span>
                  <small>{path}{path.endsWith('/') ? ' · 文件夹' : ''}</small>
                </button>
              )) : <div className="muted">没有匹配「{mention.query}」的文件或文件夹</div>}
            </div>
          )}
          <textarea
            ref={composerRef}
            value={input}
            onChange={(e) => {
              setInput(e.target.value)
              updateMention(e.target.value, e.target.selectionStart ?? e.target.value.length)
            }}
            onKeyDown={onComposerKeyDown}
            onBlur={() => setMention(null)}
            placeholder={`输入任务，Enter 发送，Shift+Enter 换行。输入 @ 引用工作区文件/文件夹，${MOD}+F 查找，${MOD}+N 新会话。`}
          />
          <button className="primary send" onClick={streamingHere ? stop : send} disabled={streaming && !streamingHere}>{streamingHere ? '停止' : '发送'}</button>
          <div className={`context-meter ${contextTokens > CONTEXT_WARN_TOKENS ? 'warn' : ''}`}>
            上下文约 {contextTokens.toLocaleString('zh-CN')} tokens（估算，含 Skill 和附件）
            {contextTokens > CONTEXT_WARN_TOKENS && ' · 内容很长，建议新开会话或移除部分附件/Skill'}
          </div>
        </div>
      </main>

      <aside className="panel">
        <div className="tabs">
          <button className={panel === 'skills' ? 'active' : ''} onClick={() => setPanel('skills')}>Skill</button>
          <button className={panel === 'memory' ? 'active' : ''} onClick={() => setPanel('memory')}>记忆</button>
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
              <p className="muted">邮箱登录后可查看订阅和用量。聊天使用上方保存的 API Key。</p>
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
              {usage && usageTradeNo && <p className="muted fine-print">滚动用量统计对应第一个订阅：{usageTradeNo}</p>}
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

        {panel === 'memory' && (
          <div className="panel-body">
            <section className="card">
              <h3>本地记忆</h3>
              <p className="muted">手动保存偏好和项目事实；只有启用且匹配当前范围的记忆会注入对话。不会自动提取或上传。</p>
              {!editingMemoryId && (
                <select value={memoryScope} onChange={(e) => setMemoryScope(e.target.value as 'global' | 'project')}>
                  <option value="global">全局记忆 · 所有项目生效</option>
                  <option value="project" disabled={!workspacePath}>当前项目记忆{workspacePath ? '' : ' · 先选择工作区'}</option>
                </select>
              )}
              <textarea className="memory-editor" value={memoryDraft} onChange={(e) => setMemoryDraft(e.target.value)} placeholder="例如：以后默认用简体中文；这个项目使用 pnpm，不要用 npm。" />
              <div className="row">
                <button className="primary" onClick={saveMemory} disabled={!memoryDraft.trim()}>{editingMemoryId ? '保存修改' : '保存记忆'}</button>
                {editingMemoryId && <button onClick={() => { setEditingMemoryId(''); setMemoryDraft('') }}>取消编辑</button>}
              </div>
              <p className="muted fine-print">当前生效 {activeMemories(memories, workspacePath).length} 条；项目记忆只在该工作区路径下生效。</p>
            </section>
            {memories.map((m) => (
              <section className={`card memory-card ${m.enabled ? '' : 'disabled'}`} key={m.id}>
                <div className="memory-head">
                  <b>{m.scope === 'global' ? '全局' : '项目'}</b>
                  <small>{m.scope === 'project' ? (m.root === workspacePath ? `${m.root} · 当前工作区` : m.root) : '所有工作区'} · {fmtTime(m.updatedAt)}</small>
                </div>
                <p className="memory-text">{m.text}</p>
                <div className="row">
                  <button onClick={() => editMemory(m)}>编辑</button>
                  <button onClick={() => toggleMemory(m)}>{m.enabled ? '停用' : '启用'}</button>
                  <button onClick={() => deleteMemory(m)}>删除</button>
                </div>
              </section>
            ))}
            {!memories.length && <p className="muted">还没有记忆。先手动保存一条，例如“以后用简体中文”。</p>}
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
              <p className="muted">从当前会话的代码块提取。HTML / SVG 可直接预览；也可复制、下载，或保存到当前工作区。</p>
            </section>
            {artifacts.map((a) => (
              <section className="artifact" key={a.id}>
                <div className="artifact-head"><b>{a.filename}</b><small>{a.language} · {a.content.length} chars</small></div>
                {preview?.id === a.id ? (
                  <>
                    {previewFull && <div className="preview-backdrop" onClick={() => setPreviewFull(false)} />}
                    <div className={previewFull ? 'artifact-preview full' : 'artifact-preview'}>
                      <div className="artifact-preview-bar">
                        {previewFull && <b>{a.filename}</b>}
                        <small title="页面脚本已禁用，不能联网、弹窗、跳转，也拿不到你的 Key、IP 和本地文件">离线沙箱 · 禁脚本/联网 · 不读 Key/文件</small>
                        <button onClick={() => openPreview(a)} title="用最新内容重新渲染">刷新</button>
                        <button onClick={() => setPreviewFull(!previewFull)}>{previewFull ? '退出全屏' : '全屏'}</button>
                        <button onClick={closePreview}>关闭</button>
                      </div>
                      <iframe title={`预览 ${a.filename}`} src={preview.url} sandbox="" referrerPolicy="no-referrer" />
                    </div>
                  </>
                ) : (
                  <ArtifactCode content={a.content.slice(0, 1200) + (a.content.length > 1200 ? '\n…' : '')} language={a.language} />
                )}
                <div className="row">
                  {previewKind(a) && preview?.id !== a.id && <button className="primary" onClick={() => openPreview(a)}>预览</button>}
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
              {workspaceNotice && <p className="notice-text" role="status">{workspaceNotice}</p>}
            </section>
            <div className="active-strip vertical">
              {currentAttachments.map((f) => <button key={f.path} onClick={() => setAttachments((prev) => prev.filter((x) => x.path !== f.path))}>{f.path} ×</button>)}
            </div>
            <div className="file-list">
              {fileRows.map((f) => (
                <button key={f.path} onClick={() => attachFile(f.path)} disabled={!!attachingPath}>
                  <span>{f.path}</span>
                  <small>{attachingPath === f.path ? '读取中…' : currentAttachments.some((a) => a.path === f.path) ? '已附加' : `${Math.ceil(f.size / 1024)}KB`}</small>
                </button>
              ))}
            </div>
            {workspacePath && !fileRows.length && <p className="muted">这个目录里没有可附加的文件（已忽略 node_modules、.git 和构建产物）。</p>}
          </div>
        )}
      </aside>
    </div>
  )
}
