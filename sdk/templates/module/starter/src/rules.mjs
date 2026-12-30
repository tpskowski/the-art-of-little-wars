export function create() {
  return { name: '' }
}

// Extend this when rules or profiles change, even with the same document schema.
/** @type {NonNullable<import('alw-sdk').Rules['migrate']>} */
export function migrate(from, document) {
  if (from.id !== '{{id}}' || from.documentSchema !== 1) throw Error('Unsupported source document')
  return { document: structuredClone(document), changes: [] }
}

/** @type {import('alw-sdk').Rules['inspect']} */
export function inspect(doc) {
  if (typeof doc.name !== 'string') throw Error('Expected a force name')
  const name = doc.name.replace(/\p{Cc}/gu, ' ').trim()
  return {
    status: name ? 'valid' : 'incomplete',
    summary: { name: name.slice(0, 100) || 'New force' },
    findings: name ? [] : [{ code: 'name', severity: 'info', message: 'Name your force.', targets: ['name'] }],
  }
}
