import { app, BrowserWindow, dialog, ipcMain, protocol, safeStorage, shell } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { readChatStream } from './chat-stream'

const MONK_ORIGIN = 'https://monk.party'
const ARTIFACT_SCHEME = 'monk-artifact'
const ARTIFACT_CSP = "default-src 'none'; script-src 'none'; connect-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'"
const MAX_ARTIFACT_PREVIEWS = 20
const artifactPreviews = new Map<string, string>()

protocol.registerSchemesAsPrivileged([{ scheme: ARTIFACT_SCHEME, privileges: { standard: true, secure: true } }])

type Settings = {
  apiKey?: string
  sessionCookie?: string
  email?: string
  workspacePath?: string
}

type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

let mainWindow: BrowserWindow | null = null
const activeChats = new Map<string, AbortController>()

function settingsFile() {
  return path.join(app.getPath('userData'), 'monk-client-settings.json')
}

async function encodeSecret(value?: string) {
  if (!value || value.startsWith('enc:v1:')) return value
  try {
    if (await safeStorage.isAsyncEncryptionAvailable()) {
      const encrypted = await safeStorage.encryptStringAsync(value)
      return `enc:v1:${encrypted.toString('base64')}`
    }
  } catch {}
  throw new Error('系统钥匙串加密不可用，无法安全保存凭据')
}

async function decodeSecret(value?: string) {
  if (!value?.startsWith('enc:v1:')) return value
  try {
    const decrypted = await safeStorage.decryptStringAsync(Buffer.from(value.slice(7), 'base64'))
    return decrypted.result
  } catch {
    return ''
  }
}

async function readStoredSettings(): Promise<Settings> {
  try {
    return JSON.parse(await fs.readFile(settingsFile(), 'utf8')) as Settings
  } catch {
    return {}
  }
}

let settingsQueue: Promise<unknown> = Promise.resolve()
let settingsTmpCounter = 0

function serializeSettings<T>(operation: () => Promise<T>): Promise<T> {
  const run = settingsQueue.then(operation, operation)
  settingsQueue = run.then(() => undefined, () => undefined)
  return run
}

async function decodeSettings(raw: Settings): Promise<Settings> {
  return { ...raw, apiKey: await decodeSecret(raw.apiKey), sessionCookie: await decodeSecret(raw.sessionCookie) }
}

async function readSettings(): Promise<Settings> {
  return serializeSettings(async () => {
    const raw = await readStoredSettings()
    const decoded = await decodeSettings(raw)
    const shouldMigrate = await safeStorage.isAsyncEncryptionAvailable().catch(() => false) && [raw.apiKey, raw.sessionCookie].some((v) => v && !v.startsWith('enc:v1:'))
    if (shouldMigrate) await writeSettings(decoded).catch(() => {})
    return decoded
  })
}

async function writeSettings(next: Settings, preserve: Partial<Settings> = {}) {
  await fs.mkdir(path.dirname(settingsFile()), { recursive: true })
  const stored = { ...next }
  for (const key of ['apiKey', 'sessionCookie'] as const) {
    stored[key] = preserve[key] !== undefined ? preserve[key] : await encodeSecret(next[key])
  }
  const file = settingsFile()
  const tmp = `${file}.${process.pid}.${Date.now()}.${settingsTmpCounter++}.tmp`
  await fs.writeFile(tmp, JSON.stringify(stored, null, 2), { encoding: 'utf8', mode: 0o600 })
  await fs.chmod(tmp, 0o600).catch(() => {})
  await fs.rename(tmp, file)
}

function publicSettings(s: Settings) {
  return {
    hasApiKey: !!s.apiKey,
    apiKeyMasked: s.apiKey ? `${s.apiKey.slice(0, 10)}••••${s.apiKey.slice(-4)}` : '',
    email: s.email || '',
    workspacePath: s.workspacePath || '',
    loggedIn: !!s.sessionCookie
  }
}

async function updateSettings(patch: Partial<Settings>) {
  return serializeSettings(async () => {
    const raw = await readStoredSettings()
    const current = await decodeSettings(raw)
    const next = { ...current, ...patch }
    const preserve: Partial<Settings> = {}
    for (const key of ['apiKey', 'sessionCookie'] as const) {
      // Unrelated settings updates must not rewrite credential bytes; legacy plaintext is migrated when encryption is available.
      if (!(key in patch) && raw[key]) preserve[key] = raw[key]
    }
    await writeSettings(next, preserve)
    return publicSettings(next)
  })
}

async function monkFetch(url: string, init: RequestInit = {}, useAccountCookie = false) {
  const settings = await readSettings()
  const headers = new Headers(init.headers)
  headers.set('user-agent', 'MonkClient/0.1')
  if (useAccountCookie) {
    headers.set('x-monk', '1')
    if (settings.sessionCookie) headers.set('cookie', settings.sessionCookie)
  }
  return fetch(url, { ...init, headers })
}

function friendlyErrorMessage(data: any, fallback: string) {
  const raw = typeof data?.error === 'string' ? data.error : data?.error?.message || data?.message || fallback
  const message = String(raw || fallback)
  if (message === 'invalid_key' || /invalid or inactive api key/i.test(message)) return 'API Key 无效或已停用'
  return message
}

async function responseError(res: Response) {
  const text = await res.text().catch(() => '')
  try {
    return friendlyErrorMessage(JSON.parse(text), `HTTP ${res.status}`)
  } catch {
    return text && !text.trim().startsWith('{') ? text.slice(0, 300) : `HTTP ${res.status}`
  }
}

async function jsonOrError(res: Response) {
  const data = await res.json().catch(() => ({}))
  if (!res.ok || data.success === false) throw new Error(friendlyErrorMessage(data, `HTTP ${res.status}`))
  return data
}

async function validateApiKey(apiKey: string) {
  const res = await monkFetch(`${MONK_ORIGIN}/monk-api/opus/key-info`, {
    headers: { authorization: `Bearer ${apiKey}` }
  })
  if (!res.ok) throw new Error(await responseError(res))
  const data = await res.json().catch(() => ({}))
  if (!data.success) throw new Error(friendlyErrorMessage(data, 'API Key 校验失败'))
}

async function meApi<T = any>(pathName: string, init: RequestInit = {}): Promise<T> {
  const res = await monkFetch(`${MONK_ORIGIN}/me/api${pathName}`, init, true)
  return jsonOrError(res) as Promise<T>
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 700,
    title: 'Monk',
    backgroundColor: '#0c0a09',
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  const openExternal = (url: string) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {})
  }
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    event.preventDefault()
    openExternal(url)
  })
  mainWindow.webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && !event.url.startsWith(`${ARTIFACT_SCHEME}://preview/`)) event.preventDefault()
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(path.join(import.meta.dirname, '../renderer/index.html'))
  }
}

async function scanWorkspace(root: string) {
  const ignored = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.turbo', 'coverage'])
  const rows: { path: string; kind: 'file' | 'dir'; size: number }[] = []
  async function walk(dir: string, depth: number) {
    if (depth > 5 || rows.length > 500) return
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const ent of entries) {
      if (ignored.has(ent.name) || ent.name.startsWith('.') && ent.name !== '.env.example') continue
      const abs = path.join(dir, ent.name)
      const rel = path.relative(root, abs).split(path.sep).join('/')
      if (ent.isDirectory()) {
        rows.push({ path: rel, kind: 'dir', size: 0 })
        await walk(abs, depth + 1)
      } else if (ent.isFile()) {
        const st = await fs.stat(abs).catch(() => null)
        rows.push({ path: rel, kind: 'file', size: st?.size || 0 })
      }
      if (rows.length > 500) return
    }
  }
  await walk(root, 0)
  return rows.sort((a, b) => a.path.localeCompare(b.path))
}

function assertInside(root: string, rel: string) {
  const abs = path.resolve(root, rel)
  const normalizedRoot = path.resolve(root)
  if (!abs.startsWith(normalizedRoot + path.sep) && abs !== normalizedRoot) throw new Error('路径越界')
  return abs
}

function insidePath(root: string, target: string) {
  return target === root || target.startsWith(root + path.sep)
}

async function assertExistingInside(root: string, rel: string) {
  const rootReal = await fs.realpath(root)
  const abs = assertInside(rootReal, rel)
  const targetReal = await fs.realpath(abs)
  if (!insidePath(rootReal, targetReal)) throw new Error('路径越界')
  return abs
}

async function assertWritableInside(root: string, rel: string) {
  const rootReal = await fs.realpath(root)
  const abs = assertInside(rootReal, rel)
  let probe = path.dirname(abs)
  let nearestReal = ''
  while (!nearestReal) {
    nearestReal = await fs.realpath(probe).catch(() => '')
    if (!nearestReal) {
      const parent = path.dirname(probe)
      if (parent === probe) throw new Error('路径越界')
      probe = parent
    }
  }
  if (!insidePath(rootReal, nearestReal)) throw new Error('路径越界')
  await fs.mkdir(path.dirname(abs), { recursive: true })
  const parentReal = await fs.realpath(path.dirname(abs))
  if (!insidePath(rootReal, parentReal)) throw new Error('路径越界')
  const targetReal = await fs.realpath(abs).catch(() => '')
  if (targetReal && !insidePath(rootReal, targetReal)) throw new Error('路径越界')
  return abs
}

function setupIpc() {
  ipcMain.handle('settings:get', async () => publicSettings(await readSettings()))
  ipcMain.handle('settings:setApiKey', async (_e, rawKey: string) => {
    const apiKey = String(rawKey || '').trim()
    if (!apiKey) return updateSettings({ apiKey: '' })
    if (!apiKey.startsWith('sk-monk-')) throw new Error('Key 应该以 sk-monk- 开头')
    await validateApiKey(apiKey)
    return updateSettings({ apiKey })
  })
  ipcMain.handle('settings:clearApiKey', async () => updateSettings({ apiKey: '' }))
  ipcMain.handle('settings:clear', async () => updateSettings({ apiKey: '', sessionCookie: '', email: '' }))

  ipcMain.handle('auth:start', async (_e, email: string) => {
    const res = await monkFetch(`${MONK_ORIGIN}/me/api/auth/email/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email })
    }, true)
    return jsonOrError(res)
  })

  ipcMain.handle('auth:verify', async (_e, payload: { email: string; code: string }) => {
    const res = await monkFetch(`${MONK_ORIGIN}/me/api/auth/email/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    }, true)
    const data = await jsonOrError(res)
    const cookie = res.headers.get('set-cookie')?.split(';')[0]
    if (cookie) await updateSettings({ sessionCookie: cookie, email: payload.email })
    return data
  })

  ipcMain.handle('account:me', async () => meApi('/me'))
  ipcMain.handle('account:usage', async (_e, tradeNo?: string) => meApi(`/usage${tradeNo ? `?tradeNo=${encodeURIComponent(tradeNo)}` : ''}`))
  ipcMain.handle('account:opusKeyInfo', async () => {
    const { apiKey } = await readSettings()
    if (!apiKey) throw new Error('先填写 Monk API Key')
    const res = await monkFetch(`${MONK_ORIGIN}/monk-api/opus/key-info`, {
      headers: { authorization: `Bearer ${apiKey}` }
    })
    return jsonOrError(res)
  })

  ipcMain.handle('skill:catalog', async () => {
    const res = await monkFetch(`${MONK_ORIGIN}/me/api/skill/catalog`, {}, true)
    return jsonOrError(res)
  })
  ipcMain.handle('skill:file', async (_e, payload: { slug: string; path?: string }) => {
    const q = new URLSearchParams({ s: payload.slug, path: payload.path || 'SKILL.md' })
    return meApi(`/skill/file?${q}`)
  })

  ipcMain.handle('workspace:choose', async () => {
    if (!mainWindow) throw new Error('窗口还没准备好')
    const r = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] })
    if (r.canceled || !r.filePaths[0]) return { canceled: true }
    const workspacePath = r.filePaths[0]
    await updateSettings({ workspacePath })
    return { canceled: false, path: workspacePath, tree: await scanWorkspace(workspacePath) }
  })
  ipcMain.handle('workspace:tree', async () => {
    const { workspacePath } = await readSettings()
    if (!workspacePath) return { path: '', tree: [] }
    return { path: workspacePath, tree: await scanWorkspace(workspacePath) }
  })
  ipcMain.handle('workspace:readFile', async (_e, rel: string) => {
    const { workspacePath } = await readSettings()
    if (!workspacePath) throw new Error('先选择工作区')
    const abs = await assertExistingInside(workspacePath, rel)
    const st = await fs.stat(abs)
    if (st.size > 240_000) throw new Error('文件超过 240KB，先拆小一点再喂给模型')
    const text = await fs.readFile(abs, 'utf8')
    return { path: rel, text, size: st.size }
  })
  ipcMain.handle('workspace:writeFile', async (_e, payload: { path: string; text: string; overwrite?: boolean }) => {
    const { workspacePath } = await readSettings()
    if (!workspacePath) throw new Error('先选择工作区')
    const rel = String(payload.path || '').replace(/^\/+/, '')
    if (!rel || rel.includes('..')) throw new Error('文件名不安全')
    const abs = await assertWritableInside(workspacePath, rel)
    await fs.writeFile(abs, String(payload.text || ''), { encoding: 'utf8', flag: payload.overwrite ? 'w' : 'wx' })
    return { path: rel, size: Buffer.byteLength(String(payload.text || '')) }
  })

  ipcMain.handle('artifact:preview', async (_e, html: string) => {
    if (typeof html !== 'string' || !html.trim()) throw new Error('没有可预览的内容')
    if (html.length > 2_000_000) throw new Error('内容超过 2MB，请下载后用浏览器打开')
    const id = crypto.randomUUID()
    artifactPreviews.set(id, html)
    while (artifactPreviews.size > MAX_ARTIFACT_PREVIEWS) artifactPreviews.delete(artifactPreviews.keys().next().value as string)
    return `${ARTIFACT_SCHEME}://preview/${id}`
  })
  ipcMain.handle('monk:stop', async (_e, requestId: string) => {
    activeChats.get(String(requestId))?.abort()
    return { ok: true }
  })

  ipcMain.handle('monk:chat', async (event, payload: { requestId: string; model: string; messages: ChatMessage[]; temperature?: number }) => {
    const send = (data: unknown) => event.sender.send('monk:chat:event', data)
    const abort = new AbortController()
    activeChats.set(payload.requestId, abort)
    try {
      const { apiKey } = await readSettings()
      if (!apiKey) throw new Error('先填写 Monk API Key')
      const res = await monkFetch(`${MONK_ORIGIN}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        signal: abort.signal,
        body: JSON.stringify({
          model: payload.model,
          messages: payload.messages,
          stream: true,
          stream_options: { include_usage: true },
          temperature: payload.temperature ?? 0.3,
          max_tokens: 64000
        })
      })
      if (!res.ok || !res.body) {
        throw new Error(await responseError(res))
      }
      await readChatStream(res.body, (delta) => send({ requestId: payload.requestId, ...delta }))
      send({ requestId: payload.requestId, type: 'done' })
      return { ok: true }
    } catch (error) {
      const message = abort.signal.aborted ? '已停止生成' : error instanceof Error ? error.message : String(error)
      send({ requestId: payload.requestId, type: abort.signal.aborted ? 'done' : 'error', error: message })
      return { ok: false }
    } finally {
      activeChats.delete(payload.requestId)
    }
  })
}

function setupArtifactProtocol() {
  protocol.handle(ARTIFACT_SCHEME, (request) => {
    const url = new URL(request.url)
    const html = url.hostname === 'preview' ? artifactPreviews.get(url.pathname.slice(1)) : undefined
    if (html === undefined) return new Response('预览已过期，请在 Artifacts 里重新点「预览」。', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
    return new Response(html, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': ARTIFACT_CSP,
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store'
      }
    })
  })
}

app.whenReady().then(() => {
  setupArtifactProtocol()
  setupIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
