import type { Cost, Data, Finding, ReleaseRef, Report, Rules } from './index.ts'

const encoder = new TextEncoder()
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim()
const label = (value: unknown, limit: number) =>
  text(value) && !/\p{Cc}/u.test(value) && encoder.encode(value).length <= limit
const unsigned = (value: number) => Number.isInteger(value) && value >= 0 && value <= 0xffffffff

function readableCost(cost: Cost) {
  return cost && label(cost.unit, 32) && unsigned(cost.scale) && cost.scale > 0 &&
    Number.isSafeInteger(cost.known) && (cost.total === null || Number.isSafeInteger(cost.total)) &&
    (cost.target === undefined || Number.isSafeInteger(cost.target))
}

function readableFinding(finding: Finding) {
  return finding && text(finding.code) && text(finding.message) &&
    ['error', 'warning', 'info'].includes(finding.severity) &&
    (finding.source === undefined || typeof finding.source === 'string') &&
    (finding.targets === undefined || (Array.isArray(finding.targets) && finding.targets.every(text)))
}

// Share the report checks between the packer and the live client. Only the
// module can decide whether a well-formed selection is legal in its game.
export function inspect(rules: Rules, doc: Data): Report {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new Error('The module returned an unreadable document.')
  }
  const result = rules.inspect(structuredClone(doc))
  const summary = result?.summary
  if (!summary || !label(summary.name, 512) ||
    (summary.subsystem !== undefined && !label(summary.subsystem, 96)) ||
    (summary.accent !== undefined && (typeof summary.accent !== 'string' || !/^#[0-9a-f]{6}$/i.test(summary.accent))) ||
    (summary.count !== undefined && !unsigned(summary.count)) ||
    (summary.description !== undefined &&
      (typeof summary.description !== 'string' || encoder.encode(summary.description).length > 2048)) ||
    !['valid', 'incomplete', 'invalid', 'needs-review'].includes(result.status) ||
    (result.cost !== undefined && !readableCost(result.cost)) ||
    !Array.isArray(result.findings) || !result.findings.every(readableFinding)) {
    throw new Error('The module returned an unreadable inspection result.')
  }
  return result
}

// JSON.stringify calls toJSON before a replacer can see the original. Inspect
// data descriptors first and build a plain copy without invoking user hooks.
function plainData(value: unknown, path = new Set<object>()): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))) return value
  const invalid = () => new Error('The updated document contains unsupported values.')
  if (!value || typeof value !== 'object' || path.has(value)) throw invalid()
  const array = Array.isArray(value)
  const prototype = Object.getPrototypeOf(value)
  if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) throw invalid()
  path.add(value)
  const keys = Reflect.ownKeys(value).filter(key => !array || key !== 'length')
  if (array && keys.length !== value.length) throw invalid()
  const entries = keys.map((key, index) => {
    const field = Object.getOwnPropertyDescriptor(value, key)
    if (typeof key !== 'string' || (array && key !== String(index)) || !field?.enumerable || !('value' in field)) {
      throw invalid()
    }
    return [key, plainData(field.value, path)] as const
  })
  path.delete(value)
  return array ? entries.map(([, item]) => item) : Object.fromEntries(entries)
}

export function migrate(rules: Rules, from: ReleaseRef, original: Data, previousCatalog?: unknown) {
  if (typeof rules.migrate !== 'function') throw new Error('This release has no migration tool.')
  const result = rules.migrate(structuredClone(from), structuredClone(original), structuredClone(previousCatalog))
  const changes = plainData(result?.changes)
  if (!Array.isArray(changes) || !changes.every(text)) {
    throw new Error('This release returned an unreadable update report.')
  }
  const document = plainData(result.document) as Data
  return { document, changes, report: inspect(rules, document) }
}
