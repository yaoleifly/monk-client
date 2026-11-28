import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'

const MONK_ORIGIN = 'https://monk.party'

type Settings = {
  apiKey?: string
  sessionCookie?: string
  email?: string
  workspacePath?: string
}

type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

let mainWindow: BrowserWindow | null = null

function settingsFile() {
  return path.join(app.getPath('userData'), 'monk-client-settings.json')
}

async function readSettings(): Promise<Settings> {
  try {
    return JSON.parse(await fs.readFile(settingsFile(), 'utf8'))
  } catch {
    return {}
  }
}

async function writeSettings(next: Settings) {
  await fs.mkdir(path.dirname(settingsFile()), { recursive: true })
  await fs.writeFile(settingsFile(), JSON.stringify(next, null, 2), 'utf8')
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
  const current = await readSettings()
  const next = { ...current, ...patch }
  await writeSettings(next)
  return publicSettings(next)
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

async function jsonOrError(res: Response) {
  const data = await res.json().catch(() => ({}))
  if (!res.ok || data.success === false) throw new Error(data.error || `HTTP ${res.status}`)
  return data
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

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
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

function setupIpc() {
  ipcMain.handle('settings:get', async () => publicSettings(await readSettings()))
  ipcMain.handle('settings:setApiKey', async (_e, apiKey: string) => updateSettings({ apiKey: String(apiKey || '').trim() }))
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
    const abs = assertInside(workspacePath, rel)
    const st = await fs.stat(abs)
    if (st.size > 240_000) throw new Error('文件超过 240KB，先拆小一点再喂给模型')
    const text = await fs.readFile(abs, 'utf8')
    return { path: rel, text, size: st.size }
  })

  ipcMain.handle('monk:chat', async (event, payload: { requestId: string; model: string; messages: ChatMessage[]; temperature?: number }) => {
    const { apiKey } = await readSettings()
    if (!apiKey) throw new Error('先填写 Monk API Key')
    const send = (data: unknown) => event.sender.send('monk:chat:event', data)
    try {
      const res = await monkFetch(`${MONK_ORIGIN}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: payload.model,
          messages: payload.messages,
          stream: true,
          temperature: payload.temperature ?? 0.3,
          max_tokens: 64000
        })
      })
      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => '')
        throw new Error(text || `HTTP ${res.status}`)
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed.startsWith('data:')) continue
          const data = trimmed.slice(5).trim()
          if (data === '[DONE]') {
            send({ requestId: payload.requestId, type: 'done' })
            continue
          }
          try {
            const json = JSON.parse(data)
            const delta = json.choices?.[0]?.delta || {}
            const content = delta.content || ''
            const reasoning = delta.reasoning_content || delta.reasoning || ''
            if (content) send({ requestId: payload.requestId, type: 'content', content })
            if (reasoning) send({ requestId: payload.requestId, type: 'reasoning', content: reasoning })
            if (json.usage) send({ requestId: payload.requestId, type: 'usage', usage: json.usage })
          } catch {
            // ignore partial SSE json chunks
          }
        }
      }
      send({ requestId: payload.requestId, type: 'done' })
      return { ok: true }
    } catch (error) {
      send({ requestId: payload.requestId, type: 'error', error: error instanceof Error ? error.message : String(error) })
      return { ok: false }
    }
  })
}

app.whenReady().then(() => {
  setupIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
