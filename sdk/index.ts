/** The browser contract for hostApi 1. Modules have no runtime dependency on the client. */
export type Data = Record<string, unknown>
export type Theme = 'light' | 'dark'
export type Status = 'valid' | 'incomplete' | 'invalid' | 'needs-review'
export type SaveStatus = 'saved' | 'pending' | 'saving' | 'failed' | 'conflict' | 'recovered'

export interface Manifest {
  id: string
  title: string
  version: string
  hostApi: 1
  documentSchema: number
  rules: string
  catalog: string
  ui: string
  styles: string
  labels: { singular: string; plural: string; count: string }
  examples?: string[]
  capabilities?: ('print' | 'settings' | 'migrate')[]
}

export interface ReleaseRef {
  id: string
  title?: string
  version: string
  digest: string
  documentSchema: number
}

export interface Backup {
  format: 'little-wars-roster'
  version: 1
  release: ReleaseRef
  document: Data
}

export interface Cost {
  unit: string
  scale: number
  known: number
  total: number | null
  target?: number
}

export interface Finding {
  code: string
  severity: 'error' | 'warning' | 'info'
  message: string
  targets?: string[]
  source?: string
}

export interface Report {
  status: Status
  summary: { name: string; description?: string; count?: number }
  cost?: Cost
  findings: Finding[]
}

export interface Rules {
  /** Called once before create or inspect. Catalog data is pinned to this release. */
  configure?(catalog: unknown): void
  create(setup: Data): Data
  /** Throw on a structurally unreadable document. Invalid forces still return reports. */
  inspect(document: Data): Report
  migrate?(from: ReleaseRef, document: Data): { document: Data; changes: string[] }
}

export interface Snapshot {
  document: Data
  report: Report
  saveStatus: SaveStatus
  theme: Theme
  settings: Data
}

export interface Session {
  readonly snapshot: Snapshot
  readonly catalog: unknown
  asset(path: string): string
  change(document: Data): void
  setSettings(settings: Data): void
}

export interface Editor {
  update(snapshot: Snapshot): void
  dispose(): void
  focus?(target: string): void
}

export interface UI {
  mount(root: HTMLElement, session: Session): Editor
}
