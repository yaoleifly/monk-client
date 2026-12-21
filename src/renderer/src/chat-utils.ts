export type HistoryMessage = { id: string; role: 'user' | 'assistant'; content: string }
export type Artifact = { id: string; filename: string; language: string; content: string; messageId: string }

export const CONTEXT_WARN_TOKENS = 96_000

export function estimateTokens(text: string) {
  if (!text) return 0
  const cjk = text.match(/[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/g)?.length || 0
  return cjk + Math.ceil((text.length - cjk) / 4)
}

export function editedHistory<T extends HistoryMessage>(messages: T[], id: string, content: string) {
  const index = messages.findIndex((m) => m.id === id)
  const text = content.trim()
  if (index < 0 || messages[index].role !== 'user' || !text) return null
  return {
    base: [...messages.slice(0, index), { ...messages[index], content: text }],
    replaced: messages.length - index - 1,
    rollback: messages.slice(index)
  }
}

export function attachmentsForWorkspace<T extends { root: string }>(attachments: T[], root: string) {
  return root ? attachments.filter((a) => a.root === root) : []
}

export function extractArtifacts<T extends HistoryMessage>(messages: T[], options: { includeUnclosed?: boolean } = {}): Artifact[] {
  const out: Artifact[] = []
  const ext: Record<string, string> = { javascript: 'js', typescript: 'ts', tsx: 'tsx', jsx: 'jsx', python: 'py', shell: 'sh', bash: 'sh', html: 'html', css: 'css', json: 'json', markdown: 'md', md: 'md', yaml: 'yaml', yml: 'yml' }
  for (const m of messages) {
    if (m.role !== 'assistant' || !m.content) continue
    let open = 0
    let blockIndex = 0
    let contentIndent = 0
    let info = ''
    let buf: string[] = []
    const close = () => {
      const index = blockIndex++
      const content = buf.length ? `${buf.join('\n')}\n` : ''
      if (content.trim()) {
        const fileHint = info.match(/(?:file|filename|path)=([^\s]+)/i)?.[1] || info.match(/([\w.-]+\/[\w./-]+\.[A-Za-z0-9]+)/)?.[1] || ''
        const lang = (info.split(/\s+/)[0] || 'text').toLowerCase()
        const suffix = ext[lang] || (lang === 'text' ? 'txt' : lang.replace(/[^a-z0-9]/g, '') || 'txt')
        const filename = fileHint ? fileHint.split('/').filter(Boolean).join('/') : `artifact-${out.length + 1}.${suffix}`
        out.push({ id: `${m.id}-${index}`, filename, language: lang, content, messageId: m.id })
      }
      open = 0
      contentIndent = 0
      info = ''
      buf = []
    }
    for (const rawLine of m.content.split('\n')) {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
      if (!open) {
        const start = line.match(/^( {0,3})(`{3,})[ \t]*([^`]*)$/)
        if (start) {
          open = start[2].length
          contentIndent = start[1].length
          info = (start[3] || '').trim()
          buf = []
        }
        continue
      }
      const end = line.match(/^ {0,3}(`{3,})[ \t]*$/)
      if (end && end[1].length >= open) {
        close()
      } else {
        let stripped = 0
        while (stripped < contentIndent && line[stripped] === ' ') stripped++
        buf.push(line.slice(stripped))
      }
    }
    if (open && options.includeUnclosed) close()
  }
  return out
}

export function matchRanges(text: string, query: string) {
  const q = query.trim().toLowerCase()
  if (!q || !text) return []
  let folded = ''
  const starts: number[] = []
  const ends: number[] = []
  let at = 0
  for (const ch of text) {
    const low = ch.toLowerCase()
    for (let k = 0; k < low.length; k++) {
      starts.push(at)
      ends.push(at + ch.length)
    }
    folded += low
    at += ch.length
  }
  const out: { start: number; end: number }[] = []
  for (let i = folded.indexOf(q); i >= 0; i = folded.indexOf(q, i + q.length)) {
    out.push({ start: starts[i], end: ends[i + q.length - 1] })
  }
  return out
}

export function findInThread<T extends { id: string; content: string }>(messages: T[], query: string) {
  if (!query.trim()) return []
  return messages.filter((m) => matchRanges(m.content, query).length > 0).map((m) => m.id)
}

export function stepIndex(current: number, total: number, delta: 1 | -1) {
  if (total <= 0) return -1
  if (current < 0) return delta > 0 ? 0 : total - 1
  return (current + delta + total) % total
}

export type KeyLike = { key: string; shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; isComposing?: boolean; keyCode?: number }

export function isSendKey(e: KeyLike) {
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return false
  return !e.shiftKey && !e.altKey
}

export function isModShortcut(e: KeyLike, key: string, mac: boolean) {
  if (e.key.toLowerCase() !== key || e.shiftKey || e.altKey) return false
  return mac ? !!e.metaKey && !e.ctrlKey : !!e.ctrlKey && !e.metaKey
}

export function mentionAt(text: string, caret: number) {
  const before = text.slice(0, caret)
  const match = before.match(/(^|\s)@([^\s@]*)$/)
  if (!match) return null
  return { start: caret - match[2].length - 1, query: match[2] }
}

export function rankMentionFiles(paths: string[], query: string, limit = 8) {
  const q = query.toLowerCase()
  const scored: { path: string; score: number }[] = []
  for (const p of paths) {
    const lower = p.toLowerCase()
    const name = lower.split('/').pop() || lower
    let score = -1
    if (!q) score = 1
    else if (name.startsWith(q)) score = 4
    else if (name.includes(q)) score = 3
    else if (lower.startsWith(q)) score = 2
    else if (lower.includes(q)) score = 1
    if (score >= 0) scored.push({ path: p, score })
  }
  return scored.sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path)).slice(0, limit).map((x) => x.path)
}

export function applyMention(text: string, start: number, caret: number, path: string) {
  const insert = `@${path} `
  const next = text.slice(0, start) + insert + text.slice(caret).replace(/^ /, '')
  return { text: next, caret: start + insert.length }
}

export function mentionedPaths(text: string, paths: string[]) {
  return mentionRefs(text, paths).listed
}

const TRAILING_PUNCT = /[,.;:!?)\]}>'"，。；：！？、）】》」』]+$/
const MENTION_PATTERN = /(?<=^|[\s、，。；：！？（【《「『"“‘'])@([^\s@]+)/g
const MENTION_PATH_CONTINUATION = /[\w./+-]/
const UNLISTED_DELIMITER = /[,;:!?)\]}>'"“”‘’，。；：！？、（【《「『）】》」』]/
const FOLDER_REFERENCE_DELIMITER = /[,;:!?()\]}>'"“”‘’，。；：！？、（【《「『）】》」』]/

function parentheticalIntroducesExtension(token: string, openIndex: number) {
  const asciiClose = token.indexOf(')', openIndex + 1)
  const fullClose = token.indexOf('）', openIndex + 1)
  const closes = [asciiClose, fullClose].filter((i) => i >= 0)
  if (!closes.length) return false
  return /^\.[A-Za-z0-9]{1,8}/.test(token.slice(Math.min(...closes) + 1))
}

function mentionDelimiterIndex(token: string) {
  let parens = 0
  for (let i = 0; i < token.length; i++) {
    const ch = token[i]
    if (ch === '(' || ch === '（') {
      if (looksLikeFilePath(token.slice(0, i)) && !parentheticalIntroducesExtension(token, i)) return i
      parens++
      continue
    }
    if (ch === ')' || ch === '）') {
      if (parens) {
        parens--
        continue
      }
      return i
    }
    if (!parens && UNLISTED_DELIMITER.test(ch)) return i
  }
  return -1
}

function looksLikeParenthesizedFileSuffix(rest: string) {
  return /^[（(][^)）]*[)）]\.[A-Za-z0-9]{1,8}/.test(rest)
}

export type WorkspaceMentionHints = { dirs?: string[]; files?: string[] }

export function mentionRefs(text: string, paths: string[], workspaceHints: WorkspaceMentionHints = {}) {
  const listed: string[] = []
  const unlisted: string[] = []
  for (const match of text.matchAll(MENTION_PATTERN)) {
    const token = match[1].replace(/^[\"'“‘]+/, '')
    const hit = paths
      .filter((p) => token.startsWith(p) && (token.length === p.length || !MENTION_PATH_CONTINUATION.test(token[p.length])))
      .sort((a, b) => b.length - a.length)[0]
    if (hit) {
      if (!listed.includes(hit)) listed.push(hit)
      continue
    }
    const cachedHit = (workspaceHints.files || [])
      .map((f) => f.replace(/^\/+|\/+$/g, ''))
      .filter(Boolean)
      .filter((p) => token.startsWith(p) && (token.length === p.length || !MENTION_PATH_CONTINUATION.test(token[p.length])))
      .sort((a, b) => b.length - a.length)[0]
    if (cachedHit) {
      if (!unlisted.includes(cachedHit)) unlisted.push(cachedHit)
      continue
    }
    const delimiterIndex = mentionDelimiterIndex(token)
    const candidate = (delimiterIndex >= 0 ? token.slice(0, delimiterIndex) : token).replace(TRAILING_PUNCT, '').replace(/^\.\//, '')
    if (!candidate.endsWith('/') && (looksLikeFilePath(candidate) || looksLikeWorkspacePath(candidate, workspaceHints)) && !unlisted.includes(candidate)) unlisted.push(candidate)
  }
  return { listed, unlisted: unlisted.filter((p) => !listed.includes(p)) }
}

function looksLikeFilePath(token: string) {
  if (!token || token.includes('..') || token.startsWith('/') || /^[a-z][\w+.-]*:/i.test(token)) return false
  return /^[\w.\+/()\-\u4e00-\u9fff（）]+$/.test(token) && /\.[A-Za-z0-9]{1,8}$/.test(token) && !/^\.[A-Za-z0-9]+$/.test(token)
}



function looksLikeWorkspacePath(token: string, hints: WorkspaceMentionHints) {
  if (!token || token.includes('..') || token.startsWith('/') || /^[a-z][\w+.-]*:/i.test(token)) return false
  const clean = (raw: string) => raw.replace(/^\/+|\/+$/g, '')
  const dirs = (hints.dirs || []).map(clean).filter(Boolean)
  if (dirs.some((hint) => hint === token)) return false
  if ((hints.files || []).some((raw) => clean(raw) === token)) return true
  if (!token.includes('/')) return false
  return dirs.some((hint) => {
    return token.startsWith(`${hint}/`)
  })
}

export function mentionFolderRefs(text: string, directories: string[], filePaths: string[] = []) {
  const listed: string[] = []
  const unlisted: string[] = []
  const dirs = directories.map((d) => d.replace(/^\/+|\/+$/g, '')).filter(Boolean).sort((a, b) => b.length - a.length)
  const files = filePaths.map((f) => f.replace(/^\/+|\/+$/g, '')).filter(Boolean).sort((a, b) => b.length - a.length)
  for (const match of text.matchAll(MENTION_PATTERN)) {
    const token = match[1].replace(/^["'“‘]+/, '').replace(/^(?:\.\/)+/, '')
    const exactDirHit = dirs.find((dir) => token === dir || token === `${dir}/`)
    if (exactDirHit) {
      if (!listed.includes(exactDirHit)) listed.push(exactDirHit)
      continue
    }
    const fileHit = files.find((path) => token.startsWith(path) && (token.length === path.length || !MENTION_PATH_CONTINUATION.test(token[path.length])))
    if (fileHit) continue
    const hit = dirs.find((dir) => {
      if (!token.startsWith(dir) || token.length <= dir.length) return false
      let rest = token.slice(dir.length)
      if (rest.startsWith('/')) rest = rest.slice(1)
      return !!rest && FOLDER_REFERENCE_DELIMITER.test(rest[0]) && !looksLikeParenthesizedFileSuffix(rest)
    })
    if (hit) {
      if (!listed.includes(hit)) listed.push(hit)
      continue
    }
    const delimiterIndex = token.search(UNLISTED_DELIMITER)
    const rawCandidate = delimiterIndex >= 0 ? token.slice(0, delimiterIndex) : token
    const candidate = rawCandidate.replace(TRAILING_PUNCT, '').replace(/^\.\//, '').replace(/\/+$/, '')
    const explicitFolder = rawCandidate.replace(TRAILING_PUNCT, '').endsWith('/')
    if (explicitFolder && candidate && !candidate.includes('..') && !candidate.startsWith('/') && !/^[a-z][\w+.-]*:/i.test(candidate) && !unlisted.includes(candidate)) unlisted.push(candidate)
  }
  return { listed, unlisted: unlisted.filter((p) => !listed.includes(p)) }
}

export type WorkspaceFileEntry = { path: string; size: number }

function folderFileRank(path: string, size: number): [number, number, number, string] {
  const lower = path.toLowerCase()
  const name = lower.split('/').pop() || lower
  let group = 3
  if (/^(readme|docs?|guide)/.test(name)) group = 0
  else if (/^(package\.json|pnpm-workspace\.yaml|tsconfig|vite\.config|electron\.vite\.config|\.env\.example)/.test(name)) group = 1
  else if (/^(index|main|app)\./.test(name)) group = 2
  else if (/test|spec|fixture|mock/.test(lower)) group = 5
  if (size > 12_000) group += 4
  return [group, path.split('/').length, size, path]
}

export function selectFolderFiles(entries: WorkspaceFileEntry[], folder: string, maxFiles = 8, maxBytes = 24_000) {
  const root = folder.replace(/^\/+|\/+$/g, '')
  const prefix = `${root}/`
  const files = entries
    .filter((f) => f.path.startsWith(prefix))
    .sort((a, b) => {
      const aa = folderFileRank(a.path, a.size)
      const bb = folderFileRank(b.path, b.size)
      return aa[0] - bb[0] || aa[1] - bb[1] || aa[2] - bb[2] || String(aa[3]).localeCompare(String(bb[3]))
    })
  const selected: WorkspaceFileEntry[] = []
  const skipped: WorkspaceFileEntry[] = []
  let bytes = 0
  for (const file of files) {
    if (selected.length < maxFiles && bytes + file.size <= maxBytes) {
      selected.push(file)
      bytes += file.size
    } else {
      skipped.push(file)
    }
  }
  return { selected, skipped, total: files.length, bytes }
}



export type AttachmentSource = 'manual' | 'mention' | 'folder'

export function preserveExplicitAttachmentSources<T extends { root: string; path: string; source?: AttachmentSource }>(fresh: T[], current: { root: string; path: string; source?: AttachmentSource }[]) {
  return fresh.map((item) => {
    const existing = current.find((a) => a.root === item.root && a.path === item.path)
    return item.source === 'folder' && existing?.source && existing.source !== 'folder' ? { ...item, source: existing.source } : item
  })
}


export function classifyFolderAttachmentOmissions<T extends { path: string; source?: AttachmentSource }>(
  existing: T[],
  visiblePaths: string[],
  successfulPaths: string[],
  unreadablePaths: string[],
  prefix: string
) {
  const visible = new Set(visiblePaths)
  const successful = new Set(successfulPaths)
  const unreadable = new Set(unreadablePaths)
  const stale: string[] = []
  const managed: string[] = []
  for (const item of existing) {
    if (!item.path.startsWith(prefix) || successful.has(item.path)) continue
    if (!visible.has(item.path) || unreadable.has(item.path)) {
      stale.push(item.path)
    } else if (item.source === 'folder') {
      managed.push(item.path)
    }
  }
  return { stale, managed }
}

export function omitStaleAttachmentPaths(missing: string[], folderOmit: string[], added: { path: string }[]) {
  const fresh = new Set(added.map((a) => a.path))
  return [...new Set([...missing, ...folderOmit.filter((path) => !fresh.has(path))])]
}

export function mergeAttachments<T extends { root: string; path: string }>(current: T[], fresh: T[]) {
  const same = (a: T, b: T) => a.root === b.root && a.path === b.path
  return [...current.map((a) => fresh.find((f) => same(a, f)) || a), ...fresh.filter((f) => !current.some((a) => same(a, f)))]
}



export function sortThreads<T extends { pinned?: boolean; updatedAt: number }>(threads: T[]) {
  return [...threads].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt)
}

export function closeUnclosedFences(text: string) {
  let open = 0
  for (const rawLine of text.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (!open) {
      const start = line.match(/^( {0,3})(`{3,})[ \t]*([^`]*)$/)
      if (start) open = start[2].length
      continue
    }
    const end = line.match(/^ {0,3}(`{3,})[ \t]*$/)
    if (end && end[1].length >= open) open = 0
  }
  return open ? `${text.replace(/\s+$/, '')}\n${'`'.repeat(open)}` : text
}

export function chatToMarkdown(chat: { title: string; model: string; updatedAt: number; messages: { role: 'user' | 'assistant'; content: string; at: number; usage?: any }[] }) {
  const lines = [
    `# ${chat.title || '新会话'}`,
    '',
    `- 模型：${chat.model}`,
    `- 更新时间：${new Date(chat.updatedAt).toISOString()}`,
    ''
  ]
  for (const m of chat.messages) {
    lines.push(`## ${m.role === 'user' ? '你' : 'Monk'} · ${new Date(m.at).toISOString()}`, '', m.content ? closeUnclosedFences(m.content) : '_（空消息）_')
    if (m.usage) {
      const total = m.usage.total_tokens || Number(m.usage.prompt_tokens || 0) + Number(m.usage.completion_tokens || 0)
      lines.push('', `> tokens: ${total}（in ${m.usage.prompt_tokens || 0} / out ${m.usage.completion_tokens || 0}）`)
    }
    lines.push('')
  }
  return `${lines.join('\n').trimEnd()}\n`
}


export function detectMemoryCandidates(text: string, limit = 2) {
  const out: string[] = []
  const push = (raw: string) => {
    const text = raw.trim().replace(/[，。；！？,.;!?]+$/g, '').slice(0, 160)
    if (text.length >= 4 && !/^(怎么|如何)/.test(text) && !out.includes(text)) out.push(text)
  }
  for (const match of text.matchAll(/(?:请|麻烦)?记住[，,：:\s]*([^。！？\n]{4,120})/g)) push(match[1])
  for (const match of text.matchAll(/(?:^|[\s。！？；;])(以后[^。！？\n]{4,120})/g)) push(match[1])
  for (const match of text.matchAll(/(?:^|[\s。！？；;])((?:这个项目|本项目)[^。！？\n]{4,120})/g)) push(match[1])
  return out.slice(0, limit)
}

export type MemoryItem = { id: string; scope: 'global' | 'project'; root: string; text: string; enabled: boolean; updatedAt: number }

export function activeMemories<T extends MemoryItem>(memories: T[], workspacePath: string) {
  return memories.filter((m) => m.enabled && m.text.trim() && (m.scope === 'global' || (m.scope === 'project' && m.root === workspacePath)))
}

export type PreviewKind = 'html' | 'svg'

export function previewKind(a: { language: string; filename: string; content: string }): PreviewKind | null {
  const lang = a.language.toLowerCase()
  const ext = a.filename.toLowerCase().split('.').pop() || ''
  if (lang === 'html' || lang === 'htm' || ext === 'html' || ext === 'htm') return 'html'
  if (lang === 'svg' || ext === 'svg') return 'svg'
  if ((lang === 'xml' || lang === 'text') && /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(a.content)) return 'svg'
  return null
}

export function previewDocument(a: { language: string; filename: string; content: string }) {
  const kind = previewKind(a)
  if (kind === 'html') {
    return /^\s*(<!doctype|<html[\s>])/i.test(a.content) ? a.content : `<!doctype html><html><head><meta charset="utf-8"></head><body>${a.content}</body></html>`
  }
  if (kind === 'svg') {
    const svg = a.content.replace(/^\s*<\?xml[^>]*>/i, '')
    return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%}body{display:flex;align-items:center;justify-content:center;background:#fff}svg{max-width:100%;max-height:100%}</style></head><body>${svg}</body></html>`
  }
  return ''
}
