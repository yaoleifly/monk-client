/// <reference types="vite/client" />

type MonkBridge = {
  getSettings: () => Promise<any>
  setApiKey: (apiKey: string) => Promise<any>
  clearApiKey: () => Promise<any>
  clearSettings: () => Promise<any>
  authStart: (email: string) => Promise<any>
  authVerify: (email: string, code: string) => Promise<any>
  accountMe: () => Promise<any>
  accountUsage: (tradeNo?: string) => Promise<any>
  opusKeyInfo: () => Promise<any>
  skillCatalog: () => Promise<any>
  skillFile: (slug: string, path?: string) => Promise<any>
  chooseWorkspace: () => Promise<any>
  workspaceTree: () => Promise<any>
  readWorkspaceFile: (path: string) => Promise<any>
  writeWorkspaceFile: (path: string, text: string, overwrite?: boolean) => Promise<any>
  previewArtifact: (html: string) => Promise<string>
  chat: (payload: any) => Promise<any>
  stopChat: (requestId: string) => Promise<any>
  onChatEvent: (listener: (payload: any) => void) => () => void
}

interface Window {
  monk: MonkBridge
}
