import type { PrintChoice, Printing } from './index.ts'

function choices(items: readonly PrintChoice[]) {
  if (!Array.isArray(items) || !items.length) throw new Error('Expected print choices.')
  const ids = new Set<string>()
  for (const item of items) {
    if (typeof item?.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.id) ||
        ids.has(item.id) || typeof item.title !== 'string' || !item.title.trim()) {
      throw new Error('Invalid print title or duplicate or invalid print ID.')
    }
    ids.add(item.id)
  }
  return ids
}

// The packer and browser check the same optional UI export.
export function checkPrinting(printing: Printing) {
  if (typeof printing?.render !== 'function') throw new Error('Missing print renderer.')
  const layouts = choices(printing.layouts)
  if (printing.options === undefined) return
  if (!Array.isArray(printing.options)) throw new Error('Expected a list of print options.')
  if (printing.options.length) choices(printing.options)
  for (const option of printing.options) {
    if (option.layouts !== undefined && (!Array.isArray(option.layouts) || !option.layouts.length ||
        option.layouts.some((id: string) => !layouts.has(id)))) throw new Error('Invalid print layout reference.')
    if (option.type === 'checkbox' && typeof option.default === 'boolean') continue
    if (option.type === 'select' && choices(option.choices).has(option.default)) continue
    throw new Error('Invalid print option type or default.')
  }
}
