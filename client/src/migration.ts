import type { Editor, Report, Session, UI } from '../../sdk/index.ts'
import { migrate } from '../../sdk/inspect.ts'
import type { Client, Entry, Notice, Release, Roster } from './api.ts'
import { latestAvailable } from './api.ts'
import { costText, loadModule, ref } from './modules.ts'
import type { Module } from './modules.ts'
import type { Draft } from './drafts.ts'

// Both releases come from the enabled registry, ordered by semantic version.
// An unavailable pin is a recovery case, never permission to downgrade.
export function newerRelease(item: Entry, pin?: Release, latest?: Release) {
  if (pin?.enabled && pin.available && pin.digest === item.release.digest &&
      latest?.manifest.id === item.release.id && latest.enabled && latest.available &&
      latest.manifest.version.split('+')[0] !== item.release.version.split('+')[0]) return latest
}

const status = { valid: 'Valid', invalid: 'Invalid', incomplete: 'Incomplete', 'needs-review': 'Needs review' }
const cost = (report: Report) => report.cost ? costText(report.cost) : 'No cost'

export async function copySource(api: Pick<Client, 'open' | 'systems'>, item: Entry) {
  const original = await api.open(item.id)
  const releases = await api.systems()
  const release = releases.find(r => r.digest === original.release.digest && r.enabled && r.available)
  if (!release || release.manifest.id !== item.release.id) throw new Error('The saved release is unavailable. Refresh your library.')
  return { original, release, latest: latestAvailable(releases).get(item.release.id) }
}

export function describeChanges(before: Report, after: Report, details: string[]) {
  const lines: string[] = []
  if (cost(before) !== cost(after)) lines.push(cost(before) + ' → ' + cost(after))
  else if (before.cost && after.cost) {
    const a = before.cost, b = after.cost
    if ((['total', 'known', 'target'] as const).some(key => {
      const x = a[key], y = b[key]
      return x == null || y == null ? x !== y : BigInt(x) * BigInt(b.scale) !== BigInt(y) * BigInt(a.scale)
    })) lines.push('The calculated cost changed.')
  }
  if (before.status !== after.status) lines.push(status[before.status] + ' → ' + status[after.status])
  if (before.summary.count !== after.summary.count && before.summary.count != null && after.summary.count != null) {
    lines.push('Count changed from ' + before.summary.count + ' to ' + after.summary.count + '.')
  }
  for (const detail of details) lines.push(detail)
  // Stable codes and targets avoid reporting copy edits as rule changes.
  const key = (f: Report['findings'][number]) => JSON.stringify([f.code, f.severity, f.targets?.slice().sort() ?? []])
  const previous = new Map<string, string[]>()
  for (const finding of before.findings) {
    const id = key(finding)
    if (!previous.has(id)) previous.set(id, [])
    previous.get(id)!.push(finding.message)
  }
  for (const finding of after.findings) {
    if (!previous.get(key(finding))?.pop()) lines.push(finding.message)
  }
  for (const messages of previous.values()) {
    for (const message of messages) lines.push('Resolved — ' + message)
  }
  const changes = [...new Set(lines.map(line => line.trim()))]
  // Bound the history entry independently of the editor's full findings.
  if (changes.length > 50) changes.splice(49, Infinity, 'And ' + (changes.length - 49) + ' more changes.')
  return changes.map(line => line.length > 500 ? Array.from(line).slice(0, 499).join('') + '…' : line)
}

export type Opened = { roster: Roster; release?: Release }

export async function startEditor(ui: Promise<UI>, style: Promise<void>, root: HTMLElement, session: Session,
  active: () => boolean): Promise<Editor | undefined> {
  const [entry] = await Promise.all([ui, style])
  if (!active()) return
  if (typeof entry.mount !== 'function') throw new Error('Missing editor entry point.')
  const editor = entry.mount(root, session)
  try {
    if (typeof editor?.update !== 'function' || typeof editor?.dispose !== 'function') {
      throw new Error('Incomplete editor interface.')
    }
    if (active()) return editor
  } catch (error) {
    if (typeof editor?.dispose === 'function') editor.dispose()
    throw error
  }
  editor.dispose()
}

// Hold the browser lock until the dialog has actually opened and the server
// has acknowledged it. A tab closed before display leaves the reports unread.
export async function presentUpdates(api: Pick<Client, 'notices' | 'seen'>, id: string, revision: number,
  show: (items: Notice[]) => Promise<boolean>, locks?: LockManager) {
  async function present() {
    const items = (await api.notices(id)).filter(item => item.revision <= revision)
    if (items.length && await show(items)) {
      await Promise.all(items.map(item => api.seen(id, item.revision)))
    }
  }
  if (locks) await locks.request('alw-updates-' + id, present)
  else await present()
}

// A draft can outlive an update in another tab. Convert only its contents.
// The queue still needs the original base revision to detect the conflict.
export async function recoverDocument(api: Pick<Client, 'systems'>, draft: Draft, destination: Module, load = loadModule) {
  const target = destination.release
  if (draft.release.digest === target.digest) return draft.document
  const releases = await api.systems()
  const source = releases.find(r => r.digest === draft.release.digest)
  const current = releases.findIndex(r => r.digest === target.digest)
  if (!source?.available || current < 0 || releases.indexOf(source) <= current ||
      source.manifest.id !== target.manifest.id || !target.manifest.capabilities?.includes('auto-migrate')) {
    throw new Error('This draft needs its original release. You can download it from the library.')
  }
  const original = await load(source)
  return migrate(destination.rules, ref(source), draft.document, original.catalog).document
}

export async function openList(api: Pick<Client, 'open' | 'systems'>, id: string, system: string): Promise<Opened> {
  // Refresh on navigation even when the library is still showing a cached index.
  const [roster, releases] = await Promise.all([api.open(id), api.systems()])
  if (roster.release.id !== system) throw new Error('This list belongs to a different game.')
  const release = releases.find(r => r.digest === roster.release.digest)
  return { roster, release }
}
