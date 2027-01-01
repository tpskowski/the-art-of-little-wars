import type { Printing, PrintSettings, Snapshot, Session } from '../../sdk/index.ts'

export const pageChoices = {
  paper: { A4: 'A4', Letter: 'Letter', Legal: 'Legal', A5: 'A5' },
  orientation: { portrait: 'Portrait', landscape: 'Landscape' },
  margin: { normal: 'Normal (15 mm)', narrow: 'Narrow (8 mm)', wide: 'Wide (25 mm)', none: 'None' },
  colour: { colour: 'Colour', grayscale: 'Grayscale', 'ink-saving': 'Ink-saving' },
  textSize: { normal: 'Normal', small: 'Small', large: 'Large' },
  density: { normal: 'Normal', compact: 'Compact', relaxed: 'Relaxed' },
}

export const summaryLayout = { id: 'summary', title: 'List summary' }
export function visibleOptions(printing: Printing | undefined, layout: string) {
  return printing?.options?.filter(o => !o.layouts || o.layouts.includes(layout)) ?? []
}

// Reconcile stored choices with the currently installed release. Never forward stale keys.
export function printSettings(printing: Printing | undefined, selected: string, stored?: string | null) {
  const layouts = printing?.layouts ?? [summaryLayout]
  const layout = layouts.find(l => l.id === selected)?.id ?? layouts[0].id
  let saved: Partial<PrintSettings> = {}
  try { saved = JSON.parse(stored || '{}') ?? {} } catch { /* restore defaults */ }
  const settings: PrintSettings = {
    layout, paper: 'A4', orientation: 'portrait', margin: 'normal',
    colour: 'colour', textSize: 'normal', density: 'normal', options: {},
  }
  for (const key of Object.keys(pageChoices) as (keyof typeof pageChoices)[]) {
    const value = saved[key]
    if (typeof value === 'string' && Object.hasOwn(pageChoices[key], value)) {
      Object.assign(settings, { [key]: value })
    }
  }
  for (const option of visibleOptions(printing, layout)) {
    const value = saved.options?.[option.id]
    const valid = option.type === 'checkbox' ? typeof value === 'boolean' : option.choices.some(c => c.id === value)
    settings.options[option.id] = valid ? value! : option.default
  }
  return settings
}

export function pageStyle(settings: PrintSettings) {
  const { paper, orientation, margin, colour, textSize, density } = settings
  const size = { A4: [210, 297], Letter: [215.9, 279.4], Legal: [215.9, 355.6], A5: [148, 210] }[paper]
  const [width, height] = orientation === 'portrait' ? size : size.reverse()
  const mm = { none: 0, narrow: 8, normal: 15, wide: 25 }[margin]
  const pt = { small: 9, normal: 11, large: 13 }[textSize]
  const spacing = { compact: 0.7, normal: 1, relaxed: 1.35 }[density]
  return {
    width, height,
    css: `
      @page { size: ${width}mm ${height}mm; margin: ${mm}mm; }
      :root {
        color-scheme: light; background: white; color: #191919;
        --alw-print-width: ${width - 2 * mm}mm; --alw-print-height: ${height - 2 * mm}mm;
        --alw-print-size: ${pt}pt; --alw-print-spacing: ${spacing};
        font: var(--alw-print-size)/${1.1 + spacing * .25} Georgia, serif;
      }
      body { margin: 0; }
      @media screen { body { padding: ${mm}mm; } }
      main { display: flow-root; overflow-wrap: anywhere; }
      @layer alw-print {
        :where(main h1, main h2, main h3, main p, main ul, main ol) { margin-block: calc(.65em * var(--alw-print-spacing)); }
      }
      main img { max-width: 100%; }
      main pre { white-space: pre-wrap; margin: 0; font: inherit; }
      ${colour === 'colour' ? '' : 'main img, main svg { filter: grayscale(1); } main { filter: grayscale(1); }'}
      ${colour === 'ink-saving' ? 'main, main * { background: none !important; color: black !important; box-shadow: none !important; text-shadow: none !important; }' : ''}
    `,
  }
}

export interface PrintSource extends Pick<Session, 'asset' | 'catalog'> {
  printing?: Printing
  snapshot: Snapshot
  summary: string
  stylesheet: string
}

export async function renderSheet(doc: Document, source: PrintSource, settings: PrintSettings, signal: AbortSignal, helpers = '') {
  const { printing, snapshot, summary, asset, catalog } = source
  doc.title = snapshot.report.summary.name
  const style = doc.createElement('style')
  style.textContent = pageStyle(settings).css + helpers
  doc.head.append(style)
  const root = doc.createElement('main')
  root.dataset.alwPrint = settings.layout
  root.dataset.colour = settings.colour
  doc.body.append(root)
  if (printing) {
    const link = doc.createElement('link')
    link.rel = 'stylesheet'
    link.href = source.stylesheet
    const loaded = new Promise<void>((resolve, reject) => {
      link.onload = () => resolve()
      link.onerror = () => reject(new Error('Could not load print styles.'))
    })
    doc.head.prepend(link)
    await loaded
    signal.throwIfAborted()
    await printing.render(root, structuredClone(snapshot), structuredClone(settings), { asset, catalog, signal })
  } else {
    const text = doc.createElement('pre')
    text.textContent = summary
    root.append(text)
  }
  signal.throwIfAborted()
  if (!root.childNodes.length) throw new Error('The print layout is empty.')
  let missingArtwork = false
  await Promise.all(Array.from(doc.images, async img => {
    img.loading = 'eager'
    try {
      await img.decode()
    } catch {
      signal.throwIfAborted()
      missingArtwork = true
      if (img.alt) img.replaceWith(doc.createTextNode(img.alt))
      else img.remove()
    }
  }))
  signal.throwIfAborted()
  if (!root.childNodes.length) throw new Error('The print layout is empty.')
  await doc.fonts.ready
  return missingArtwork
}
