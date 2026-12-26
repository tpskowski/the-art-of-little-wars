import type { Data, Manifest, ReleaseRef, Report, Backup } from '../../sdk/index.ts'

export type Role = 'admin' | 'player'
export type Account = { id: string; username: string; role: Role }
export type SessionInfo = { account: Account | null; needsSetup: boolean }
export type Summary = Report['summary'] & Partial<Pick<Report, 'cost' | 'status'>>
export type Release = {
  manifest: Manifest
  digest: string
  assetBase: string
  enabled: boolean
  isDefault: boolean
  available: boolean
  installedAt: number
}
export type Receipt = { id: string; revision: number; updatedAt: number }
export type Entry = Receipt & { archived: boolean; summary: Summary; release: ReleaseRef }
export type Roster = Entry & { document: Data }
export type Revision = { revision: number; savedAt: number; summary: Summary }
export type Index = { lists: Entry[]; releases: Release[] }
export type Edit = { document: Data; summary: Summary }

// A registry refresh can finish after a newer autosave was acknowledged.
// Accept its release list, but never move a roster back to an older revision.
export function refreshIndex(previous: Index | undefined, incoming: Index): Index {
  if (!previous) return incoming
  const known = new Map(previous.lists.map(row => [row.id, row]))
  const lists = incoming.lists.map(row => {
    const current = known.get(row.id)
    return current && current.revision > row.revision ? current : row
  })
  return { ...incoming, lists: lists.sort((a, b) => b.updatedAt - a.updatedAt) }
}

export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.'
}

export function apiUrl(path: string) {
  return new URL('./api/v1/' + path, document.baseURI).href
}

type Auth = { account: Account; expired: () => void }

export function client(auth?: Auth) {
  async function request<T>(path: string, method = 'GET', body?: unknown, revision?: number): Promise<T> {
    const headers = new Headers()
    if (auth) headers.set('X-Account-ID', auth.account.id)
    if (method !== 'GET') headers.set('X-Little-Wars', '1')
    if (revision != null) headers.set('If-Match', '"' + revision + '"')
    if (body !== undefined && !(body instanceof Blob)) headers.set('Content-Type', 'application/json')
    let response
    try {
      response = await fetch(apiUrl(path), {
        method, headers, credentials: 'same-origin', mode: 'same-origin',
        body: body instanceof Blob ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(45000),
      })
    } catch {
      throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.')
    }
    if (!response.ok) {
      if (response.status === 401) auth?.expired()
      const text = await response.text()
      let message = text
      try { message = JSON.parse(text).error } catch { /* Framework rejections are plain text. */ }
      if (response.status === 413) message = 'This file is too large.'
      throw new ApiError(response.status, message?.slice(0, 400) || 'Request failed (' + response.status + ').')
    }
    return response.status === 204 ? undefined as T : response.json()
  }

  return {
    session: () => request<SessionInfo>('session'),
    enter: (setup: boolean, username: string, password: string) =>
      request<Account>(setup ? 'setup' : 'login', 'POST', { username, password }),
    logout: () => request<void>('logout', 'POST'),
    accounts: () => request<Account[]>('admin/accounts'),
    addPlayer: (username: string, password: string) =>
      request<Account>('admin/accounts', 'POST', { username, password }),
    releases: () => request<Release[]>('admin/releases'),
    install: (file: File) => request<Release>('admin/releases', 'POST', file),
    change: (digest: string, action: string) => request<Release>('admin/releases/' + digest, 'PUT', { action }),
    remove: (digest: string) => request<void>('admin/releases/' + digest, 'DELETE'),
    index: async (): Promise<Index> => {
      const [lists, releases] = await Promise.all([request<Entry[]>('rosters'), request<Release[]>('systems')])
      return { lists, releases }
    },
    open: (id: string) => request<Roster>('rosters/' + id),
    create: (releaseDigest: string, edit: Edit, source: 'new' | 'copy' | 'backup' = 'new') =>
      request<Receipt>('rosters', 'POST', { releaseDigest, ...edit, source }),
    save: (id: string, revision: number, edit: Edit) =>
      request<Receipt>('rosters/' + id, 'PUT', edit, revision),
    archive: (item: Entry) =>
      request<Receipt>('rosters/' + item.id, 'PATCH', { archived: !item.archived }, item.revision),
    history: (id: string) => request<Revision[]>('rosters/' + id + '/history'),
    restore: (id: string, revision: number, source: number) =>
      request<Receipt>('rosters/' + id + '/restore', 'POST', { revision: source }, revision),
    backup: (id: string) => request<Backup>('rosters/' + id + '/backup'),
  }
}

export type Client = ReturnType<typeof client>
