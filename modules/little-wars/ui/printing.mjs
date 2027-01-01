import { points, quantity, timeFor } from '../rules.mjs'

export async function blueUniform(url, signal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error('Missing figure')
  const svg = await response.text()
  return svg.replaceAll('#ca3c2e', '#325b97').replaceAll('#9f2520', '#1d3c71').replaceAll('#fa7951', '#6c9acf')
}

export function budget({ total, target }) {
  const difference = Math.abs(total - target)
  return difference === 0 ? '✓  Force complete' : points(difference) +
    (difference === 2 ? ' point ' : ' points ') + (total > target ? 'over budget' : 'remaining')
}

export const printing = {
  layouts: [
    { id: 'muster', title: 'Muster sheet' },
    { id: 'compact', title: 'Compact roster' },
  ],
  options: [
    { id: 'figures', title: 'Show painted figures', type: 'checkbox', default: true, layouts: ['muster'] },
    { id: 'time', title: 'Include move time', type: 'checkbox', default: true },
    { id: 'guidance', title: 'Field notes', type: 'select', default: 'none', choices: [
      { id: 'none', title: 'None' }, { id: 'findings', title: 'Force findings' },
      { id: 'all', title: 'Findings and crew rules' },
    ] },
  ],
  async render(root, { document: force, report }, { layout, options, colour }, { catalog, asset, signal }) {
    const { pieces, preset, guidance } = catalog
    const full = layout === 'muster'
    const el = (tag, text = '', cls = '') => {
      const node = root.ownerDocument.createElement(tag)
      node.textContent = text
      if (cls) node.className = cls
      return node
    }
    root.dataset.side = force.side
    const header = el('header', '', 'alw-print-header')
    const meta = el('div', '', 'alw-print-meta')
    meta.append(el('strong', 'Little Wars'), el('span', force.side === 'red' ? 'Red army' : 'Blue army'))
    header.append(meta, el('h1', report.summary.name))
    if (full) header.append(el('p', preset.title + ' · ' + points(preset.target) + '-point selection'))
    root.append(header)

    const table = el('table', '', 'alw-print-table')
    const head = el('thead')
    const row = el('tr')
    for (const label of full ? ['Arm', 'Number', 'Each', 'Points'] : ['Arm', 'Number', 'Points']) {
      const cell = el('th', label, label === 'Arm' ? '' : 'alw-print-number')
      cell.scope = 'col'
      row.append(cell)
    }
    head.append(row)
    const body = el('tbody')
    const images = []
    for (const piece of pieces) {
      const count = force[piece.id]
      const line = el('tr')
      const arm = el('th')
      arm.scope = 'row'
      if (full && options.figures && colour !== 'ink-saving') {
        const img = el('img')
        img.alt = ''
        const url = asset(piece.image)
        if (force.side === 'blue' && piece.id !== 'guns') {
          images.push(blueUniform(url, signal).then(svg => {
            img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
          }).catch(() => {
            signal.throwIfAborted()
            // Leave this image without a source. The host handles missing artwork.
          }))
        } else img.src = url
        arm.append(img)
      }
      arm.append(piece.label)
      line.append(arm, el('td', count, 'alw-print-number'))
      if (full) line.append(el('td', points(piece.price), 'alw-print-number'))
      line.append(el('td', points(count * piece.price), 'alw-print-number'))
      body.append(line)
    }
    table.append(head, body)
    root.append(table)

    const summary = el('section', '', 'alw-print-keep lw-strength')
    const total = el('div', '', 'alw-print-meta')
    total.append(el('strong', points(report.cost.total) + ' / ' + points(report.cost.target) + ' points'),
      el('span', budget(report.cost)))
    summary.append(total)
    const details = el('div', '', 'alw-print-meta')
    details.append(el('span', quantity(force.infantry + force.cavalry, 'soldier') + ' · ' +
      quantity(force.guns, 'gun') + ' · ' + quantity(report.summary.count, 'piece')))
    if (options.time) details.append(el('span', 'Suggested move time · ' + timeFor(force, guidance)))
    summary.append(details)
    root.append(summary)

    if (options.guidance !== 'none') {
      const notes = el('section', '', 'alw-print-card')
      notes.append(el('h2', 'Field notes'))
      for (const finding of report.findings) notes.append(el('p', finding.message))
      if (options.guidance === 'all') notes.append(el('p', 'Each gun needs ' + guidance.crew + ' soldiers nearby to move or fire.'))
      if (notes.children.length > 1) root.append(notes)
    }
    if (full) root.append(el('footer', 'H. G. Wells · Little Wars · Chapter III'))
    await Promise.all(images)
  },
}
