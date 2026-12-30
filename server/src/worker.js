// Only JSON crosses the worker boundary. No filesystem, network or native module access.
globalThis.structuredClone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
globalThis.TextEncoder = class {
  encode(input = '') {
    const s = String(input)
    const bytes = new Uint8Array(s.length * 3)
    let i = 0
    for (const ch of s) {
      let n = ch.codePointAt(0)
      if (n >= 0xd800 && n <= 0xdfff) n = 0xfffd
      if (n < 128) { bytes[i++] = n; continue }
      if (n < 2048) bytes[i++] = 192 | n >> 6
      else {
        if (n < 65536) bytes[i++] = 224 | n >> 12
        else { bytes[i++] = 240 | n >> 18; bytes[i++] = 128 | (n >> 12 & 63) }
        bytes[i++] = 128 | (n >> 6 & 63)
      }
      bytes[i++] = 128 | (n & 63)
    }
    return bytes.subarray(0, i)
  }
}
function runRules(rules, input, catalog, previous) {
  const { document, before, from } = JSON.parse(input)
  rules.configure?.(JSON.parse(catalog))
  if (!from) return JSON.stringify(inspect(rules, document))
  const result = migrate(rules, from, document, JSON.parse(previous))
  if (before.disabled) {
    before.findings = result.report.findings
    before.status ??= result.report.status
    before.cost ??= result.report.cost
  }
  const changes = describeChanges(before, result.report, result.changes)
  return JSON.stringify({ edit: { document: result.document, summary: summarize(result.report) }, changes })
}
