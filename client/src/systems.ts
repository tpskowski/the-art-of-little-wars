import { latestAvailable } from './api.ts'
import type { Entry, Index, Release } from './api.ts'

export type System = {
  id: string
  title: string
  current?: Release
  lists: Entry[]
  active: number
}

// A disabled system can still have saved lists. Keep it reachable
// for recovery, but only an available release can create a new list.
export function librarySystems({ releases, lists }: Index) {
  const latest = latestAvailable(releases)
  const systems = new Map<string, System>()
  function include(id: string, title?: string) {
    const current = latest.get(id)
    if (!systems.has(id)) {
      systems.set(id, { id, title: current?.manifest.title ?? title ?? id, current, lists: [], active: 0 })
    }
    return systems.get(id)!
  }
  for (const { manifest } of releases) include(manifest.id, manifest.title)
  for (const list of lists) {
    const system = include(list.release.id, list.release.title)
    system.lists.push(list)
    system.active++
  }
  return { systems: [...systems.values()].sort((a, b) => a.title.localeCompare(b.title)), latest }
}
