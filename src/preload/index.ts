import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('monk', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setApiKey: (apiKey: string) => ipcRenderer.invoke('settings:setApiKey', apiKey),
  clearApiKey: () => ipcRenderer.invoke('settings:clearApiKey'),
  clearSettings: () => ipcRenderer.invoke('settings:clear'),
  authStart: (email: string) => ipcRenderer.invoke('auth:start', email),
  authVerify: (email: string, code: string) => ipcRenderer.invoke('auth:verify', { email, code }),
  accountMe: () => ipcRenderer.invoke('account:me'),
  accountUsage: (tradeNo?: string) => ipcRenderer.invoke('account:usage', tradeNo),
  opusKeyInfo: () => ipcRenderer.invoke('account:opusKeyInfo'),
  skillCatalog: () => ipcRenderer.invoke('skill:catalog'),
  skillFile: (slug: string, path?: string) => ipcRenderer.invoke('skill:file', { slug, path }),
  chooseWorkspace: () => ipcRenderer.invoke('workspace:choose'),
  workspaceTree: () => ipcRenderer.invoke('workspace:tree'),
  readWorkspaceFile: (path: string) => ipcRenderer.invoke('workspace:readFile', path),
  writeWorkspaceFile: (path: string, text: string, overwrite?: boolean) => ipcRenderer.invoke('workspace:writeFile', { path, text, overwrite }),
  previewArtifact: (html: string) => ipcRenderer.invoke('artifact:preview', html),
  chat: (payload: unknown) => ipcRenderer.invoke('monk:chat', payload),
  stopChat: (requestId: string) => ipcRenderer.invoke('monk:stop', requestId),
  onChatEvent: (listener: (payload: any) => void) => {
    const wrapped = (_event: unknown, payload: any) => listener(payload)
    ipcRenderer.on('monk:chat:event', wrapped)
    return () => ipcRenderer.removeListener('monk:chat:event', wrapped)
  }
})
