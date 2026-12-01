import assert from 'node:assert/strict'
import test from 'node:test'
import { readChatStream } from '../src/main/chat-stream.ts'

const encoder = new TextEncoder()
const contentFrame = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`

function stream(text: string, chunkSize = 1) {
  const bytes = encoder.encode(text)
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        controller.enqueue(bytes.slice(offset, offset + chunkSize))
      }
      controller.close()
    }
  })
}

test('preserves Chinese text across byte boundaries and CRLF frames', async () => {
  const events: unknown[] = []
  await readChatStream(stream((contentFrame('你好，Monk') + 'data: [DONE]\n\n').replaceAll('\n', '\r\n')), (event) => events.push(event))
  assert.deepEqual(events, [{ type: 'content', content: '你好，Monk' }])
})

test('reads reasoning and usage before completion', async () => {
  const events: unknown[] = []
  const frames = [
    'data: {"choices":[{"delta":{"reasoning_content":"思考"}}]}\n\n',
    contentFrame('回答'),
    'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2}}\n\n',
    'data: [DONE]\n\n'
  ].join('')
  await readChatStream(stream(frames, 11), (event) => events.push(event))
  assert.deepEqual(events, [
    { type: 'reasoning', content: '思考' },
    { type: 'content', content: '回答' },
    { type: 'usage', usage: { prompt_tokens: 5, completion_tokens: 2 } }
  ])
})

test('flushes a final data frame without a trailing newline', async () => {
  const events: unknown[] = []
  await readChatStream(stream(contentFrame('最后一段').trimEnd()), (event) => events.push(event))
  assert.deepEqual(events, [{ type: 'content', content: '最后一段' }])
})

test('finishes and cancels an open connection at DONE, ignoring later frames', async () => {
  let canceled = false
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(contentFrame('完成') + 'data: [DONE]\n\n' + contentFrame('迟到内容')))
    },
    cancel() { canceled = true }
  })
  const events: unknown[] = []
  await readChatStream(body, (event) => events.push(event))
  assert.equal(canceled, true)
  assert.equal(body.locked, false)
  assert.deepEqual(events, [{ type: 'content', content: '完成' }])
})

test('supports SSE comments and multiline data fields', async () => {
  const events: unknown[] = []
  const frames = ': heartbeat\n\ndata: \n\nevent: message\ndata: {"choices":\ndata: [{"delta":{"content":"多行"}}]}\n\n'
  await readChatStream(stream(frames), (event) => events.push(event))
  assert.deepEqual(events, [{ type: 'content', content: '多行' }])
})

test('reports in-stream API errors and preserves delivered content', async () => {
  const events: unknown[] = []
  await assert.rejects(
    readChatStream(stream(contentFrame('部分回答') + 'data: {"error":{"message":"额度不足"}}\n\n'), (event) => events.push(event)),
    /额度不足/
  )
  assert.deepEqual(events, [{ type: 'content', content: '部分回答' }])
})

test('reports malformed JSON instead of silently losing a frame', async () => {
  await assert.rejects(readChatStream(stream('data: {broken}\n\n'), () => {}), /无法解析的数据/)
})

test('propagates read failures and releases the reader', async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.error(new Error('连接中断')) }
  })
  await assert.rejects(readChatStream(body, () => {}), /连接中断/)
  assert.equal(body.locked, false)
})
