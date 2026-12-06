import assert from 'node:assert/strict'
import test from 'node:test'
import { attachmentsForWorkspace, editedHistory, estimateTokens, extractArtifacts } from '../src/renderer/src/chat-utils.ts'

const history = [
  { id: 'u1', role: 'user' as const, content: '第一问' },
  { id: 'a1', role: 'assistant' as const, content: '第一答' },
  { id: 'u2', role: 'user' as const, content: 'second' },
  { id: 'a2', role: 'assistant' as const, content: 'answer' }
]

test('editing a user message keeps earlier turns and drops later ones', () => {
  const result = editedHistory(history, 'u1', '  改过的问题  ')
  assert.ok(result)
  assert.deepEqual(result.base.map((m) => m.content), ['改过的问题'])
  assert.equal(result.replaced, 3)
  assert.deepEqual(result.rollback.map((m) => m.id), ['u1', 'a1', 'u2', 'a2'])
  assert.equal(history[0].content, '第一问')
})

test('editing the last user message replaces only its answer', () => {
  const result = editedHistory(history, 'u2', 'second v2')
  assert.deepEqual(result?.base.map((m) => m.id), ['u1', 'a1', 'u2'])
  assert.equal(result?.replaced, 1)
})

test('edit rejects assistant messages, unknown ids and empty text', () => {
  assert.equal(editedHistory(history, 'a1', 'x'), null)
  assert.equal(editedHistory(history, 'missing', 'x'), null)
  assert.equal(editedHistory(history, 'u1', '   '), null)
})

test('token estimate counts CJK per character and latin per 4 chars', () => {
  assert.equal(estimateTokens(''), 0)
  assert.equal(estimateTokens('你好世界'), 4)
  assert.equal(estimateTokens('abcdefgh'), 2)
  assert.equal(estimateTokens('你好abcd'), 3)
})

test('attachments from another workspace are never sent', () => {
  const files = [{ root: '/a', path: 'x.ts' }, { root: '/b', path: 'y.ts' }]
  assert.deepEqual(attachmentsForWorkspace(files, '/b').map((f) => f.path), ['y.ts'])
  assert.deepEqual(attachmentsForWorkspace(files, ''), [])
})

test('artifact extraction accepts indented and CRLF fences and keeps final newline', () => {
  const messages = [{ id: 'a1', role: 'assistant' as const, content: '  ```ts\r\nconst x = 1\r\n  ```\r\n' }]
  const artifacts = extractArtifacts(messages)
  assert.equal(artifacts.length, 1)
  assert.equal(artifacts[0].content, 'const x = 1\n')
  assert.equal(artifacts[0].filename, 'artifact-1.ts')
})

test('artifact extraction keeps inner short fences inside longer fences', () => {
  const messages = [{ id: 'a1', role: 'assistant' as const, content: '````md\n```ts\nconst x = 1\n```\n````\n' }]
  assert.equal(extractArtifacts(messages)[0]?.content, '```ts\nconst x = 1\n```\n')
})

test('artifact extraction ignores unfinished streaming fences', () => {
  const messages = [{ id: 'a1', role: 'assistant' as const, content: '```txt\nunfinished' }]
  assert.equal(extractArtifacts(messages).length, 0)
})

test('artifact extraction strips indentation owned by an indented fence', () => {
  const messages = [{ id: 'a1', role: 'assistant' as const, content: '  ```python\n  print(1)\n    print(2)\n  ```\n' }]
  assert.equal(extractArtifacts(messages)[0]?.content, 'print(1)\n  print(2)\n')
})
