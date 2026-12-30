import type { Backup, Cost, Data, ReleaseRef, Report, Rules, UI } from '../../sdk/index.ts'
import { apiUrl } from './api.ts'
import type { Release, Summary } from './api.ts'
export { inspect } from '../../sdk/inspect.ts'

export const label = (value: string) => value.slice(0, 1).toUpperCase() + value.slice(1)

export function amount(n: number, scale: number) {
  if (scale === 2 && n % 2 !== 0) return (n < 0 ? '−' : '') + (Math.floor(Math.abs(n) / 2) || '') + '½'
  return (n / scale).toLocaleString(undefined, { maximumFractionDigits: 6 })
}

export function costText(cost: Cost) {
  const sum = amount(cost.total ?? cost.known, cost.scale) + (cost.total == null ? ' + ?' : '')
  return sum + (cost.target == null ? '' : ' / ' + amount(cost.target, cost.scale)) + ' ' + cost.unit
}

export function summarize({ summary, cost, status }: Report): Summary {
  return {
    name: summary.name, count: summary.count, description: summary.description, status,
    ...(summary.subsystem && { subsystem: summary.subsystem }),
    ...(summary.accent && { accent: summary.accent }),
    cost: cost && { unit: cost.unit, scale: cost.scale, known: cost.known, total: cost.total, target: cost.target },
  }
}

export function ref(release: Release): ReleaseRef {
  const { id, version, documentSchema, title } = release.manifest
  return { id, version, documentSchema, title, digest: release.digest }
}

export function backup(release: ReleaseRef, document: Data): Backup {
  return { format: 'little-wars-roster', version: 1, release, document }
}

export function download(value: Backup, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = (name.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 80) || 'roster') + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function object(value: unknown): value is Data {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function readBackup(value: unknown, releases: Release[]) {
  if (!object(value) || value.format !== 'little-wars-roster' || value.version !== 1 ||
    !object(value.release) || !object(value.document) ||
    Object.keys(value).some(k => !['format', 'version', 'release', 'document'].includes(k))) {
    throw new Error('Choose a single roster JSON backup exported by this application.')
  }
  const pin = value.release
  if (Object.keys(pin).some(k => !['id', 'version', 'documentSchema', 'digest', 'title'].includes(k)) ||
    (pin.title !== undefined && (typeof pin.title !== 'string' || !pin.title.trim() || [...pin.title].length > 96))) {
    throw new Error('This backup has an invalid release reference.')
  }
  const release = releases.find(r => r.digest === pin.digest && r.manifest.id === pin.id &&
    r.manifest.version === pin.version && r.manifest.documentSchema === pin.documentSchema)
  if (!release?.available || !release.enabled) {
    throw new Error('The exact release in this backup is unavailable. Ask an administrator to reinstall or enable it.')
  }
  return { release, document: value.document }
}

export async function readBackupFile(file: File, releases: Release[]) {
  if (file.size > 8 * 1024 * 1024) throw new Error('Choose a JSON backup under 8 MiB.')
  let value
  try { value = JSON.parse(await file.text()) }
  catch { throw new Error('This file is not a readable JSON backup.') }
  return readBackup(value, releases)
}

export type Module = Awaited<ReturnType<typeof loadModule>>

export async function loadModule(release: Release) {
  if (!release.available || !release.enabled) throw new Error('The pinned release is unavailable.')
  const { manifest } = release
  const base = apiUrl(release.assetBase)
  function asset(path: string) {
    if (!path.split('/').every(part => /^[\w-][\w.-]*$/.test(part))) throw new Error('Invalid asset path.')
    return base + path
  }
  async function json(path: string) {
    const response = await fetch(asset(path), { mode: 'same-origin', signal: AbortSignal.timeout(15000) })
    if (!response.ok) throw new Error('Could not load ' + path + ' from this release.')
    return response.json()
  }
  const [rules, catalog]: [Rules, unknown] = await Promise.all([
    import(/* @vite-ignore */ asset(manifest.rules)), json(manifest.catalog),
  ])
  if (typeof rules.inspect !== 'function' || typeof rules.create !== 'function') throw new Error('Missing rules entry point.')
  rules.configure?.(catalog)
  const editor = async (): Promise<UI> => import(/* @vite-ignore */ asset(manifest.ui))
  return { rules, catalog, asset, editor, json, release }
}
