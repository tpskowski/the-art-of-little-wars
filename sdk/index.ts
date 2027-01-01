/** The browser contract for hostApi 1. Modules have no runtime dependency on the client. */
export type Data = Record<string, unknown>
export type Theme = 'light' | 'dark'
export type Status = 'valid' | 'incomplete' | 'invalid' | 'needs-review'
export type SaveStatus = 'saved' | 'pending' | 'saving' | 'failed' | 'conflict' | 'recovered'

export interface Manifest {
  id: string
  title: string
  version: string
  epoch?: number
  hostApi: 1
  documentSchema: number
  rules: string
  catalog: string
  ui: string
  styles: string
  labels: { singular: string; plural: string; count: string }
  examples?: string[]
  history?: { epoch?: number; version: string; notes: string }[]
  capabilities?: ('print' | 'settings' | 'migrate' | 'auto-migrate')[]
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
  summary: { name: string; description?: string; subsystem?: string; accent?: string; count?: number }
  cost?: Cost
  findings: Finding[]
}

export interface Migration {
  document: Data
  /** Only effects on saved selections. An empty array means no game-specific impact. */
  changes: string[]
}

export interface Subsystem {
  id: string
  title: string
  /** Optional release-relative title card, including the title in the artwork. */
  card?: string
}

export interface Rules {
  /** New lists only. The host passes the selected id to create as setup.subsystem. */
  subsystems?: readonly Subsystem[]
  /** Called once before create or inspect. Catalog data is pinned to this release. */
  configure?(catalog: unknown): void
  create(setup: Data): Data
  /** Throw on a structurally unreadable document. Invalid forces still return reports. */
  inspect(document: Data): Report
  /** Required for auto-migrate. Preserve every choice, including discontinued items. */
  migrate?(from: ReleaseRef, document: Data, previousCatalog?: unknown): Migration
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
  printing?: Printing
}

export interface PrintChoice {
  id: string
  title: string
}

export type PrintOption = PrintChoice & { layouts?: readonly string[] } & (
  | { type: 'checkbox'; default: boolean }
  | { type: 'select'; choices: readonly PrintChoice[]; default: string }
)

export interface PrintSettings {
  layout: string
  paper: 'A4' | 'Letter' | 'Legal' | 'A5'
  orientation: 'portrait' | 'landscape'
  margin: 'normal' | 'narrow' | 'wide' | 'none'
  colour: 'colour' | 'grayscale' | 'ink-saving'
  textSize: 'small' | 'normal' | 'large'
  density: 'compact' | 'normal' | 'relaxed'
  options: Record<string, boolean | string>
}

export interface Printing {
  layouts: readonly PrintChoice[]
  options?: readonly PrintOption[]
  /** Render static content in the preview document. Resolve when the DOM is complete. */
  render(root: HTMLElement, snapshot: Snapshot, settings: PrintSettings,
    context: Pick<Session, 'asset' | 'catalog'> & { signal: AbortSignal }): void | Promise<void>
}
