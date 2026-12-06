export type HistoryMessage = { id: string; role: 'user' | 'assistant'; content: string }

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
    replaced: messages.length - index - 1
  }
}

export function attachmentsForWorkspace<T extends { root: string }>(attachments: T[], root: string) {
  return root ? attachments.filter((a) => a.root === root) : []
}
