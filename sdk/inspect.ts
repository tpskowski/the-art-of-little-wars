import type { Cost, Data, Finding, Report, Rules } from './index.ts'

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
