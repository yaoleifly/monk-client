import assert from 'node:assert/strict'
import test from 'node:test'
import { activeMemories, applyMention, chatToMarkdown,
  classifyFolderAttachmentOmissions, closeUnclosedFences, detectMemoryCandidates, attachmentsForWorkspace, editedHistory, estimateTokens, extractArtifacts, findInThread, isModShortcut, isSendKey, matchRanges, mentionAt, mentionFolderRefs, mentionedPaths, mentionRefs, omitStaleAttachmentPaths, mergeAttachments, preserveExplicitAttachmentSources, previewDocument, previewKind, rankMentionFiles, selectFolderFiles, sortThreads, stepIndex } from '../src/renderer/src/chat-utils.ts'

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

test('thread search finds messages case-insensitively and wraps navigation', () => {
  assert.deepEqual(findInThread(history, 'ANSWER'), ['a2'])
  assert.deepEqual(findInThread(history, '第一'), ['u1', 'a1'])
  assert.deepEqual(findInThread(history, '   '), [])
  assert.equal(stepIndex(-1, 3, 1), 0)
  assert.equal(stepIndex(-1, 3, -1), 2)
  assert.equal(stepIndex(2, 3, 1), 0)
  assert.equal(stepIndex(0, 3, -1), 2)
  assert.equal(stepIndex(0, 0, 1), -1)
})

test('Enter sends but Shift+Enter and IME composition do not', () => {
  assert.equal(isSendKey({ key: 'Enter' }), true)
  assert.equal(isSendKey({ key: 'Enter', shiftKey: true }), false)
  assert.equal(isSendKey({ key: 'Enter', isComposing: true }), false)
  assert.equal(isSendKey({ key: 'Enter', keyCode: 229 }), false)
  assert.equal(isSendKey({ key: 'Enter', metaKey: true }), true)
  assert.equal(isSendKey({ key: 'a' }), false)
})

test('mod shortcuts use Cmd on macOS and Ctrl elsewhere', () => {
  assert.equal(isModShortcut({ key: 'n', metaKey: true }, 'n', true), true)
  assert.equal(isModShortcut({ key: 'n', ctrlKey: true }, 'n', true), false)
  assert.equal(isModShortcut({ key: 'N', ctrlKey: true }, 'n', false), true)
  assert.equal(isModShortcut({ key: 'f', ctrlKey: true, shiftKey: true }, 'f', false), false)
})

test('@ mentions are detected at the caret, ranked and inserted', () => {
  assert.deepEqual(mentionAt('看看 @src/ap', '看看 @src/ap'.length), { start: 3, query: 'src/ap' })
  assert.deepEqual(mentionAt('@', 1), { start: 0, query: '' })
  assert.equal(mentionAt('mail@example.com', 16), null)
  assert.equal(mentionAt('@a b', 4), null)
  const files = ['src/renderer/src/App.tsx', 'README.md', 'src/main/index.ts', 'tests/app.test.ts']
  assert.deepEqual(rankMentionFiles(files, 'app'), ['tests/app.test.ts', 'src/renderer/src/App.tsx'])
  assert.deepEqual(rankMentionFiles(files, 'zzz'), [])
  assert.equal(rankMentionFiles(files, '', 2).length, 2)
  assert.deepEqual(applyMention('看 @ap 吧', 2, 5, 'src/App.tsx'), { text: '看 @src/App.tsx 吧', caret: 15 })
  assert.deepEqual(mentionedPaths('读 @README.md，再看 @src/main/index.ts 和 @nope 以及 @README.md', files), ['README.md', 'src/main/index.ts'])
  assert.deepEqual(mentionedPaths('mail@README.md', files), [])
})

test('thread search ranges stay on original text offsets', () => {
  const text = 'İstanbul tanbul'
  const hits = matchRanges(text, 'tanbul')
  assert.deepEqual(hits, [{ start: 2, end: 8 }, { start: 9, end: 15 }])
  for (const h of hits) assert.equal(text.slice(h.start, h.end), 'tanbul')
  assert.deepEqual(matchRanges('İ', 'i'), [{ start: 0, end: 1 }])
  assert.deepEqual(matchRanges('ABC abc', 'B'), [{ start: 1, end: 2 }, { start: 5, end: 6 }])
  assert.deepEqual(matchRanges('x', ' '), [])
  assert.deepEqual(findInThread([{ id: 'm', content: 'İstanbul' }], 'TANBUL'), ['m'])
})

test('mention refs separate listed files, unlisted paths and plain @ words', () => {
  const files = ['README.md', 'src/main.ts']
  const refs = mentionRefs('看 @README.md、@notes.md， @src/new/file.tsx。 @./draft.txt @alice @types/node @https://x.y/a.md @../secret.txt @.env @README.md', files)
  assert.deepEqual(refs.listed, ['README.md'])
  assert.deepEqual(refs.unlisted, ['notes.md', 'src/new/file.tsx', 'draft.txt'])
  assert.deepEqual(mentionRefs('ping @bob', files), { listed: [], unlisted: [] })
})

test('refreshed attachments replace stale copies in place', () => {
  const current = [{ root: '/w', path: 'a.json', text: 'old' }, { root: '/w', path: 'b.md', text: 'b' }]
  const merged = mergeAttachments(current, [{ root: '/w', path: 'a.json', text: 'new' }, { root: '/w', path: 'c.ts', text: 'c' }])
  assert.deepEqual(merged.map((a) => `${a.path}:${a.text}`), ['a.json:new', 'b.md:b', 'c.ts:c'])
})

test('html and svg artifacts become sandbox preview documents', () => {
  const html = { language: 'html', filename: 'artifact-1.html', content: '<h1>Hi</h1>\n' }
  assert.equal(previewKind(html), 'html')
  assert.match(previewDocument(html), /^<!doctype html><html><head><meta charset="utf-8"><\/head><body><h1>Hi<\/h1>/)
  const full = { language: 'html', filename: 'index.html', content: '<!DOCTYPE html><html><body>x</body></html>\n' }
  assert.equal(previewDocument(full), full.content)
  const svg = { language: 'xml', filename: 'artifact-2.xml', content: '<?xml version="1.0"?>\n<svg viewBox="0 0 1 1"></svg>\n' }
  assert.equal(previewKind(svg), 'svg')
  assert.ok(!previewDocument(svg).includes('<?xml'))
  assert.match(previewDocument(svg), /<body>\s*<svg viewBox/)
  assert.equal(previewKind({ language: 'text', filename: 'site/page.htm', content: '<p>x</p>' }), 'html')
  assert.equal(previewKind({ language: 'ts', filename: 'a.ts', content: 'const svg = 1' }), null)
  assert.equal(previewDocument({ language: 'css', filename: 'a.css', content: 'a{}' }), '')
})

test('artifact ids stay stable when earlier replies are removed', () => {
  const first = { id: 'a1', role: 'assistant' as const, content: '```txt\nfirst\n```\n' }
  const second = { id: 'a2', role: 'assistant' as const, content: '```txt\nsecond\n```\n' }
  const before = extractArtifacts([first, second]).find((a) => a.messageId === 'a2')?.id
  const after = extractArtifacts([second]).find((a) => a.messageId === 'a2')?.id
  assert.equal(before, 'a2-0')
  assert.equal(after, before)
})

test('mention refs stop before Chinese punctuation and following prose', () => {
  assert.deepEqual(mentionRefs('看 @src/new.ts，这里继续说明', []), { listed: [], unlisted: ['src/new.ts'] })
  assert.deepEqual(mentionRefs('看 @src/new.ts,continue', []), { listed: [], unlisted: ['src/new.ts'] })
})

test('workspace filenames may contain punctuation before mention punctuation', () => {
  const files = ['src/报告（草稿）.ts']
  assert.deepEqual(mentionRefs('看 @src/报告（草稿）.ts，继续说明', files).listed, files)
  assert.deepEqual(mentionRefs('看 @src/报告（草稿）.ts，继续说明', files).unlisted, [])
})

test('quoted file mentions stop before following prose', () => {
  assert.deepEqual(mentionRefs('看 "@src/new.ts"继续说明', []), { listed: [], unlisted: ['src/new.ts'] })
  assert.deepEqual(mentionRefs('看 “@src/new.ts”继续说明', []), { listed: [], unlisted: ['src/new.ts'] })
  assert.deepEqual(mentionRefs('看 @"src/new.ts"继续说明', []), { listed: [], unlisted: ['src/new.ts'] })
})

test('memory injection includes enabled global and current project memories only', () => {
  const memories = [
    { id: 'g', scope: 'global' as const, root: '', text: '用简体中文', enabled: true, updatedAt: 1 },
    { id: 'p', scope: 'project' as const, root: '/a', text: '用 pnpm', enabled: true, updatedAt: 1 },
    { id: 'off', scope: 'global' as const, root: '', text: '停用', enabled: false, updatedAt: 1 },
    { id: 'other', scope: 'project' as const, root: '/b', text: '别的项目', enabled: true, updatedAt: 1 },
    { id: 'empty', scope: 'global' as const, root: '', text: '  ', enabled: true, updatedAt: 1 }
  ]
  assert.deepEqual(activeMemories(memories, '/a').map((m) => m.id), ['g', 'p'])
  assert.deepEqual(activeMemories(memories, '').map((m) => m.id), ['g'])
})

test('thread sorting keeps pinned threads first and recent threads before older ones', () => {
  const threads = [
    { id: 'old', updatedAt: 1 },
    { id: 'pin', updatedAt: 1, pinned: true },
    { id: 'new', updatedAt: 3 }
  ]
  assert.deepEqual(sortThreads(threads).map((t) => t.id), ['pin', 'new', 'old'])
})

test('chat markdown export contains title, metadata, messages and usage', () => {
  const md = chatToMarkdown({
    title: '测试会话',
    model: 'monk-coding',
    updatedAt: 0,
    messages: [
      { role: 'user' as const, content: '你好', at: 0 },
      { role: 'assistant' as const, content: '回答', at: 1000, usage: { total_tokens: 9, prompt_tokens: 4, completion_tokens: 5 } }
    ]
  })
  assert.match(md, /^# 测试会话\n/)
  assert.match(md, /## 你 · 1970-01-01T00:00:00\.000Z\n\n你好/)
  assert.match(md, /## Monk · 1970-01-01T00:00:01\.000Z\n\n回答/)
  assert.match(md, /> tokens: 9（in 4 \/ out 5）/)
  assert.ok(md.endsWith('\n'))
})

test('folder mentions distinguish listed folders, unlisted folders and files', () => {
  const dirs = ['src', 'src/components', 'docs（中文）']
  const refs = mentionFolderRefs('看 @src/components，再看 @src/ 和 @docs（中文）。也看 @missing/dir/ @file.ts', dirs)
  assert.deepEqual(refs.listed, ['src/components', 'src', 'docs（中文）'])
  assert.deepEqual(refs.unlisted, ['missing/dir'])
})

test('folder file selection prefers orientation files within budget', () => {
  const files = [
    { path: 'src/z.test.ts', size: 100 },
    { path: 'src/readme.md', size: 1000 },
    { path: 'src/package.json', size: 500 },
    { path: 'src/index.ts', size: 1000 },
    { path: 'src/deep/a/b/c.ts', size: 100 },
    { path: 'src/huge.ts', size: 23000 },
    { path: 'other/no.ts', size: 1 }
  ]
  const result = selectFolderFiles(files, 'src', 3, 2500)
  assert.deepEqual(result.selected.map((f) => f.path), ['src/readme.md', 'src/package.json', 'src/index.ts'])
  assert.deepEqual(result.skipped.map((f) => f.path), ['src/deep/a/b/c.ts', 'src/z.test.ts', 'src/huge.ts'])
  assert.equal(result.total, 6)
})

test('memory candidates detect explicit remember and preference phrasing only', () => {
  assert.deepEqual(detectMemoryCandidates('请记住这个项目用 pnpm，不要用 npm。然后修复测试'), ['这个项目用 pnpm，不要用 npm'])
  assert.deepEqual(detectMemoryCandidates('以后都用简体中文回答'), ['以后都用简体中文回答'])
  assert.deepEqual(detectMemoryCandidates('这个项目部署在 Cloudflare，不要用 npm'), ['这个项目部署在 Cloudflare，不要用 npm'])
  assert.deepEqual(detectMemoryCandidates('帮我记住怎么修复这个 bug'), [])
})

test('folder file selection deprioritizes oversized regular files', () => {
  const files = [
    { path: 'src/huge.ts', size: 23000 },
    { path: 'src/feature/a.ts', size: 1000 },
    { path: 'src/feature/b.ts', size: 1000 }
  ]
  assert.deepEqual(selectFolderFiles(files, 'src', 2, 24000).selected.map((f) => f.path), ['src/feature/a.ts', 'src/feature/b.ts'])
})

test('finished chats can export an unclosed fence without exposing partial streaming artifacts', () => {
  const messages = [{ id: 'a', role: 'assistant' as const, content: '```html\n<div>done</div>' }]
  assert.equal(extractArtifacts(messages).length, 0)
  const finished = extractArtifacts(messages, { includeUnclosed: true })
  assert.equal(finished.length, 1)
  assert.equal(finished[0].content, '<div>done</div>\n')
})

test('chat markdown export closes unfinished fences before later sections', () => {
  const md = chatToMarkdown({
    title: '导出',
    model: 'monk',
    updatedAt: 0,
    messages: [
      { role: 'assistant' as const, content: '```html\n<div>done</div>', at: 0, usage: { total_tokens: 1, prompt_tokens: 1, completion_tokens: 0 } },
      { role: 'user' as const, content: '下一条', at: 1 }
    ]
  })
  assert.match(md, /<div>done<\/div>\n```\n\n> tokens: 1/)
  assert.match(md, /> tokens: 1（in 1 \/ out 0）\n\n## 你 · /)
})

test('closeUnclosedFences respects longer nested fences', () => {
  assert.equal(closeUnclosedFences('````markdown\n```ts\nconst x = 1\n```'), '````markdown\n```ts\nconst x = 1\n```\n````')
  assert.equal(closeUnclosedFences('```ts\nconst x = 1\n```'), '```ts\nconst x = 1\n```')
})

test('folder mentions do not mistake files or scoped packages for folders', () => {
  assert.deepEqual(mentionFolderRefs('请看 @src/README 和 @types/node 的用法', ['src']), { listed: [], unlisted: [] })
})

test('folder mentions survive a trailing slash before punctuation and prose', () => {
  assert.deepEqual(mentionFolderRefs('看 @src/，继续', ['src']).listed, ['src'])
  assert.deepEqual(mentionFolderRefs('看 @missing/dir/，继续', ['src']).unlisted, ['missing/dir'])
})

test('folder mentions do not swallow Chinese filenames after a slash', () => {
  assert.deepEqual(mentionFolderRefs('看 @src/配置.ts', ['src']), { listed: [], unlisted: [] })
})

test('extensionless workspace file mentions use directories and cached paths as hints', () => {
  assert.deepEqual(mentionRefs('看 @src/README', [], { dirs: ['src'] }).unlisted, ['src/README'])
  assert.deepEqual(mentionRefs('看 @src/README', [], { files: ['src/README'] }).unlisted, ['src/README'])
  assert.deepEqual(mentionRefs('看 @types/node', [], {}).unlisted, [])
  assert.deepEqual(mentionRefs('看 @src/，继续', [], { dirs: ['src'] }).unlisted, [])
})

test('folder omissions never drop files freshly attached by another reference', () => {
  assert.deepEqual(omitStaleAttachmentPaths([], ['src/a.ts', 'src/b.ts'], [{ path: 'src/a.ts' }]), ['src/b.ts'])
  assert.deepEqual(omitStaleAttachmentPaths(['missing.ts'], [], []), ['missing.ts'])
})

test('folder refreshes preserve manual and direct mention attachment provenance', () => {
  const fresh = [
    { root: '/a', path: 'src/a.ts', source: 'folder' as const },
    { root: '/a', path: 'src/b.ts', source: 'folder' as const }
  ]
  const current = [
    { root: '/a', path: 'src/a.ts', source: 'manual' as const },
    { root: '/a', path: 'src/b.ts', source: 'folder' as const }
  ]
  assert.deepEqual(preserveExplicitAttachmentSources(fresh, current).map((x) => x.source), ['manual', 'folder'])
})

test('existing folders are not treated as missing files', () => {
  assert.deepEqual(mentionRefs('看 @src/components', [], { dirs: ['src', 'src/components'] }).unlisted, [])
  assert.deepEqual(mentionRefs('看 @README', [], { files: ['README'] }).unlisted, ['README'])
})

test('folder omissions remove deleted explicit files but preserve budgeted explicit files', () => {
  const existing = [
    { path: 'src/deleted.ts', source: 'manual' as const },
    { path: 'src/large.ts', source: 'manual' as const },
    { path: 'src/cached.ts', source: 'folder' as const },
    { path: 'src/fresh.ts', source: 'folder' as const }
  ]
  assert.deepEqual(
    classifyFolderAttachmentOmissions(existing, ['src/large.ts', 'src/cached.ts', 'src/fresh.ts'], ['src/fresh.ts'], [], 'src/'),
    { stale: ['src/deleted.ts'], managed: ['src/cached.ts'] }
  )
})

test('folder omissions treat unreadable explicit files as stale', () => {
  const existing = [{ path: 'src/locked.ts', source: 'manual' as const }]
  assert.deepEqual(
    classifyFolderAttachmentOmissions(existing, ['src/locked.ts'], [], ['src/locked.ts'], 'src/').stale,
    ['src/locked.ts']
  )
})

test('folder mentions normalize leading dot slash', () => {
  assert.deepEqual(mentionFolderRefs('看 @./src/tool', ['src/tool']).listed, ['src/tool'])
  assert.deepEqual(mentionRefs('看 @./src/tool', [], { dirs: ['src', 'src/tool'] }).unlisted, [])
})

test('folder mentions do not swallow plus-prefixed filenames', () => {
  assert.deepEqual(mentionFolderRefs('看 @./src/routes/+page.svelte', ['src', 'src/routes']), { listed: [], unlisted: [] })
})

test('folder mentions stop at ascii parentheses without swallowing parenthesized files', () => {
  assert.deepEqual(mentionFolderRefs('看 @docs(重点)', ['docs']).listed, ['docs'])
  assert.deepEqual(mentionFolderRefs('看 @docs(重点).ts', ['docs'], ['docs(重点).ts']), { listed: [], unlisted: [] })
  assert.deepEqual(mentionRefs('看 @docs(重点).ts', ['docs(重点).ts']).listed, ['docs(重点).ts'])
})

test('deleted ascii-parenthesis files still use cached exact path hints', () => {
  assert.deepEqual(mentionRefs('看 @docs(重点).ts', [], { files: ['docs(重点).ts'] }).unlisted, ['docs(重点).ts'])
})

test('exact folder matches win over shorter file prefixes', () => {
  assert.deepEqual(mentionFolderRefs('看 @./docs(archive)/', ['docs(archive)'], ['docs']).listed, ['docs(archive)'])
})

test('plus continuations do not resolve to shorter cached files', () => {
  assert.deepEqual(
    mentionRefs('看 @config/.config+local', [], { dirs: ['config'], files: ['config/.config'] }).unlisted,
    ['config/.config+local']
  )
})

test('uncached parenthesized file references stay missing instead of becoming folders', () => {
  assert.deepEqual(mentionFolderRefs('看 @docs(v2).md', ['docs']), { listed: [], unlisted: [] })
  assert.deepEqual(mentionRefs('看 @docs(v2).md', []).unlisted, ['docs(v2).md'])
})

test('full-width annotations after an extension do not hide file paths', () => {
  assert.deepEqual(mentionRefs('看 @.eslintrc.json（旧版）', []).unlisted, ['.eslintrc.json'])
  assert.deepEqual(mentionRefs('看 @docs(v2).md', []).unlisted, ['docs(v2).md'])
})

test('parentheses before a later extension stay inside dotted file paths', () => {
  assert.deepEqual(mentionRefs('看 @.github/release.v2(draft).md', []).unlisted, ['.github/release.v2(draft).md'])
  assert.deepEqual(mentionRefs('看 @.eslintrc.json（旧版）', []).unlisted, ['.eslintrc.json'])
})
