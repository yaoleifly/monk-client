type ChatDelta =
  | { type: 'content' | 'reasoning'; content: string }
  | { type: 'usage'; usage: unknown }

export async function readChatStream(body: ReadableStream<Uint8Array>, send: (event: ChatDelta) => void) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let dataLines: string[] = []

  function dispatch() {
    if (!dataLines.length) return false
    const data = dataLines.join('\n')
    dataLines = []
    if (!data.trim()) return false
    if (data.trim() === '[DONE]') return true
    let json
    try {
      json = JSON.parse(data)
    } catch {
      throw new Error('模型返回了无法解析的数据，请重新生成')
    }
    if (json.error) throw new Error(typeof json.error === 'string' ? json.error : json.error.message || '模型返回错误，请重试')
    const delta = json.choices?.[0]?.delta || {}
    if (delta.content) send({ type: 'content', content: delta.content })
    const reasoning = delta.reasoning_content || delta.reasoning
    if (reasoning) send({ type: 'reasoning', content: reasoning })
    if (json.usage) send({ type: 'usage', usage: json.usage })
    return false
  }

  function consumeLine(line: string) {
    if (!line) return dispatch()
    if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''))
    return false
  }

  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
      let newline: number
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '')
        buffer = buffer.slice(newline + 1)
        if (consumeLine(line)) return
      }
      if (done) {
        if (buffer) consumeLine(buffer.replace(/\r$/, ''))
        dispatch()
        return
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
