import type { Data, Manifest, ReleaseRef, Report, Backup } from '../../sdk/index.ts'

export type Role = 'admin' | 'player'
export type Account = { id: string; username: string; displayName: string; email: string | null; role: Role }
export type Invitation = { id: string; email: string; expiresAt: number }
export type SessionInfo = { account: Account | null; needsSetup: boolean }
export type Summary = Report['summary'] & Partial<Pick<Report, 'cost' | 'status'>>
export type UpgradeProgress = {
  digest: string; total: number; archived: number; completed: number; failed: number
  done: boolean
}
export type Release = {
  migration?: UpgradeProgress
  manifest: Manifest
  digest: string
  assetBase: string
  hasCard?: boolean
  hasBanner?: boolean
  hasLogo?: boolean
  hasListLogo?: boolean
  subsystemLogos?: string[]
  hasDarkListLogo?: boolean
  badges?: string[]
  enabled: boolean
  sourceUrl?: string
  sourceFile?: string
  available: boolean
  installedAt: number
}
export type PackagePreview = {
  enabled: boolean
  automatic: boolean
  listCount: number
  archivedCount: number
  manifest: Manifest
  digest: string
  installedVersion: string | null
  newer: boolean
  installed: boolean
}

// The registry orders releases by descending semantic version within each game.
export function latestAvailable(releases: Release[]) {
  const latest = new Map<string, Release>()
  for (const release of releases) {
    const { id } = release.manifest
    if (release.enabled && release.available && !latest.has(id)) latest.set(id, release)
  }
  return latest
}

export type Receipt = { id: string; revision: number; updatedAt: number }
export type Entry = Receipt & { createdVersion?: string; archived: boolean; summary: Summary; release: ReleaseRef }
export type Roster = Entry & { document: Data }
export type UpdateReport = { from: string; to: string; changes: string[] }
export type Notice = { revision: number; report: UpdateReport }
export type Revision = { revision: number; savedAt: number; summary: Summary; migration?: UpdateReport }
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
        signal: method === 'POST' && ['admin/releases', 'admin/backups'].includes(path.split('?')[0]) ? undefined : AbortSignal.timeout(45000),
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

  function sendPackage<T>(path: string, source: File | string, update?: string, expected?: string) {
    const query = new URLSearchParams()
    if (update) query.set('update', update)
    if (expected) query.set('expected', expected)
    if (typeof source !== 'string') query.set('file', source.name)
    return request<T>('admin/releases' + path + (query.size ? '?' + query : ''), 'POST',
      typeof source === 'string' ? { url: source } : source)
  }

  return {
    session: () => request<SessionInfo>('session'),
    enter: (setup: boolean, username: string, password: string, email?: string) =>
      request<Account>(setup ? 'setup' : 'login', 'POST', setup ? { displayName: username, email, password } : { username, password }),
    logout: () => request<void>('logout', 'POST'),
    accounts: () => request<Account[]>('admin/accounts'),
    backups: () => request<BackupStatus>('admin/backups'),
    manageBackup: (action: string, id?: string, confirm?: string) =>
      request<BackupResult>('admin/backups', 'POST', { action, id, confirm }),
    invitations: () => request<Invitation[]>('admin/invitations'),
    invite: (email: string, replaceId?: string) =>
      request<{ invitation: Invitation; token: string }>('admin/invitations', 'POST', { email, replaceId }),
    revoke: (id: string) => request<void>('admin/invitations/' + id, 'DELETE'),
    previewInvite: (token: string) => request<{ email: string }>('invitations/preview', 'POST', { token }),
    acceptInvite: (token: string, displayName: string, password: string) =>
      request<Account>('invitations/accept', 'POST', { token, displayName, password }),
    releases: () => request<Release[]>('admin/releases'),
    progress: (digest: string) => request<UpgradeProgress | null>('admin/releases/' + digest + '/progress'),
    versions: (system: string) => request<{ version: string; notes: string }[]>('systems/' + system + '/history'),
    checkPackage: (source: File | string, update?: string) =>
      sendPackage<PackagePreview>('/check', source, update),
    install: (source: File | string, update?: string, expected?: string) =>
      sendPackage<Release>('', source, update, expected),
    change: (digest: string, action: 'enable' | 'disable') =>
      request<Release>('admin/releases/' + digest, 'PUT', { action }),
    remove: (digest: string) => request<void>('admin/releases/' + digest, 'DELETE'),
    index: async (): Promise<Index> => {
      const [lists, releases] = await Promise.all([request<Entry[]>('rosters'), request<Release[]>('systems')])
      return { lists, releases }
    },
    open: (id: string) => request<Roster>('rosters/' + id),
    systems: () => request<Release[]>('systems'),
    notices: (id: string) => request<Notice[]>('rosters/' + id + '/updates'),
    seen: (id: string, revision: number) => request<void>('rosters/' + id + '/updates', 'POST', { revision }),
    migrate: (row: Roster, releaseDigest: string, edit: Edit, changes: string[]) =>
      request<Receipt>('rosters/' + row.id + '/migrate', 'POST', {
        fromDigest: row.release.digest, releaseDigest, edit, changes,
      }, row.revision),
    create: (releaseDigest: string, edit: Edit, source: 'new' | 'copy' | 'backup' = 'new') =>
      request<Receipt>('rosters', 'POST', { releaseDigest, ...edit, source }),
    save: (id: string, revision: number, edit: Edit) =>
      request<Receipt>('rosters/' + id, 'PUT', edit, revision),
    deleteList: (item: Entry) =>
      request<void>('rosters/' + item.id, 'DELETE', undefined, item.revision),
    history: (id: string) => request<Revision[]>('rosters/' + id + '/history'),
    restore: (id: string, revision: number, source: number) =>
      request<Receipt>('rosters/' + id + '/restore', 'POST', { revision: source }, revision),
    backup: (id: string) => request<Backup>('rosters/' + id + '/backup'),
  }
}

export type Client = ReturnType<typeof client>

export type BackupResult = {
  id: string
  created: string
  version: string
  reason: string
  recovery?: string
  candidates?: string[]
  alw: {
    systems: { id: string; version: string; epoch: number; digest: string }[]
    counts: { accounts: number; rosters: number; revisions: number; migrationReports: number }
  }
}
export type BackupStatus = {
  stale: boolean
  maxAgeSeconds: number | null
  version: string
  healthy: boolean
  keep: number
  last: { state: string; command: string; at: number } | null
  keyConfigured: boolean
  mirrorConfigured: boolean
  entries: (BackupResult & { file: string; verified: boolean; encrypted: boolean; mirrored: boolean; sha256?: string })[]
}
