import { createContext, useContext } from 'react'
import type { Theme } from '../../sdk/index.ts'
import type { Account, Client, Index, Receipt, Summary } from './api.ts'
import type { Draft } from './drafts.ts'
import type { SaveQueue } from './queue.ts'

export type Workspace = {
  account: Account
  api: Client
  theme: Theme
  queues: Map<string, SaveQueue>
  index?: Index
  drafts: Draft[]
  storageError: boolean
  refresh: () => void
  committed: (receipt: Receipt, summary: Summary) => void
  notify: (message: string) => void
}

export const WorkspaceContext = createContext<Workspace | null>(null)

export function useWorkspace() {
  return useContext(WorkspaceContext)!
}

export function parseRoute(hash: string) {
  const [path, query] = hash.slice(1).split('?')
  const params = new URLSearchParams(query)
  const match = /^\/systems\/([a-z0-9-]+)(?:\/lists\/([a-z0-9-]+))?$/.exec(path)
  return {
    admin: path === '/admin' || path === '/admin/accounts',
    accounts: path === '/admin/accounts',
    system: match?.[1], roster: match?.[2],
    archive: params.has('archive'),
    draft: params.get('draft'),
  }
}

export function libraryUrl(system?: string, archived?: boolean) {
  return (system ? '#/systems/' + system : '#/') + (archived ? '?archive' : '')
}

export function rosterUrl(system: string, id: string, draft?: string) {
  return libraryUrl(system) + '/lists/' + id + (draft ? '?draft=' + draft : '')
}

export function pref(key: string, value?: string) {
  try {
    if (value != null) localStorage.setItem('lw:' + key, value)
    return localStorage.getItem('lw:' + key)
  } catch { return null }
}
