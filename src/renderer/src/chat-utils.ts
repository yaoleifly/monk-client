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

export function extractArtifacts<T extends HistoryMessage>(messages: T[]): Artifact[] {
  const out: Artifact[] = []
  const ext: Record<string, string> = { javascript: 'js', typescript: 'ts', tsx: 'tsx', jsx: 'jsx', python: 'py', shell: 'sh', bash: 'sh', html: 'html', css: 'css', json: 'json', markdown: 'md', md: 'md', yaml: 'yaml', yml: 'yml' }
  for (const m of messages) {
    if (m.role !== 'assistant' || !m.content) continue
    let open = 0
    let contentIndent = 0
    let info = ''
    let buf: string[] = []
    const close = () => {
      const content = buf.length ? `${buf.join('\n')}\n` : ''
      if (content.trim()) {
        const fileHint = info.match(/(?:file|filename|path)=([^\s]+)/i)?.[1] || info.match(/([\w.-]+\/[\w./-]+\.[A-Za-z0-9]+)/)?.[1] || ''
        const lang = (info.split(/\s+/)[0] || 'text').toLowerCase()
        const suffix = ext[lang] || (lang === 'text' ? 'txt' : lang.replace(/[^a-z0-9]/g, '') || 'txt')
        const filename = fileHint ? fileHint.split('/').filter(Boolean).join('/') : `artifact-${out.length + 1}.${suffix}`
        out.push({ id: `${m.id}-${out.length}`, filename, language: lang, content, messageId: m.id })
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
  }
  return out
}
