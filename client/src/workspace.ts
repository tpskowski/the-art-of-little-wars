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
  navigate: (href: string, replace?: boolean) => void
  committed: (receipt: Receipt, summary: Summary) => void
  setActiveName: (name?: string) => void
  listActions: HTMLDivElement | null
  notify: (message: string) => void
}

export const WorkspaceContext = createContext<Workspace | null>(null)

export function useWorkspace() {
  return useContext(WorkspaceContext)!
}

// One path segment keeps relative client and API URLs rooted at the same
// directory on both a direct visit and a prefix-stripping reverse proxy.
export function parseRoute(href: string) {
  const { pathname, searchParams, hash } = new URL(href)
  const [path, query] = hash.slice(1).split('?')
  const legacy = /^\/systems\/([a-z0-9-]+)(?:\/lists\/([a-z0-9-]+))?$/.exec(path)
  const params = legacy || path === '/' ? new URLSearchParams(query) : searchParams
  const system = legacy?.[1] ?? /\/([a-z0-9-]+)$/.exec(pathname)?.[1]
  const roster = legacy?.[2] ?? params.get('list')
  const archive = params.has('archive')
  return {
    admin: path === '/admin' || path === '/admin/accounts' || path === '/admin/backups',
    backups: path === '/admin/backups',
    accounts: path === '/admin/accounts',
    system, versions: params.has('versions'),
    roster: system && roster && /^[a-z0-9-]+$/.test(roster) ? roster : undefined,
    all: !system && (archive || params.has('lists')),
    draft: params.get('draft'),
  }
}

export function libraryUrl(system?: string) {
  return './' + (system ?? '') + (system ? '' : '?lists')
}

export function rosterUrl(system: string, id: string, draft?: string) {
  return libraryUrl(system) + '?list=' + id + (draft ? '&draft=' + encodeURIComponent(draft) : '')
}

export function pref(key: string, value?: string) {
  try {
    if (value != null) localStorage.setItem('lw:' + key, value)
    return localStorage.getItem('lw:' + key)
  } catch { return null }
}
