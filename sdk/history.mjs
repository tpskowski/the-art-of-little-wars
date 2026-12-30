// Both inputs come from validated manifests. Ignore build metadata, and
// compare numeric identifiers exactly even when they exceed JS safe integers.
export function earlierVersion(source, target, sourceEpoch = 0, targetEpoch = 0) {
  if (sourceEpoch !== targetEpoch) return sourceEpoch < targetEpoch
  const parts = version => version.split('+')[0].replace('-', '.').split('.')
  const a = parts(source), b = parts(target)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === b[i]) continue
    if (a[i] === undefined || b[i] === undefined) return i === 3 ? !b[i] : !a[i]
    const numericA = /^\d+$/.test(a[i]), numericB = /^\d+$/.test(b[i])
    if (numericA !== numericB) return numericA
    return numericA ? BigInt(a[i]) < BigInt(b[i]) : a[i] < b[i]
  }
  return false
}

export function checkHistory(manifest) {
  if (!manifest.history?.length) return
  const seen = new Set()
  for (const { version, notes, epoch = 0 } of manifest.history) {
    if (!notes.trim() || seen.has(version) || (version === manifest.version && epoch !== (manifest.epoch ?? 0)) ||
        earlierVersion(manifest.version, version, manifest.epoch, epoch))
      throw Error('Invalid version history for ' + version)
    seen.add(version)
  }
  if (!seen.has(manifest.version)) throw Error('Include release notes for ' + manifest.version)
}
