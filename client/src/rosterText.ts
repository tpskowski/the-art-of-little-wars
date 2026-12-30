import type { Report } from '../../sdk/index.ts'
import { costText } from './modules.ts'

// Installed editors own their document formats. Use their rendered roster, never
// the raw document, catalog, inspector, search results or private draft metadata.
function readable(node: Node): string {
  if (node.nodeType === 3) return node.textContent?.replace(/\s+/g, ' ') ?? ''
  if (!(node instanceof Element) || node.matches('style,script,svg,.citation,[aria-hidden=true]')) return ''
  if (node.matches('pre')) return node.textContent ?? ''
  const text = Array.from(node.childNodes, readable).join('')
  if (node.matches('h2')) return '\n\n' + text + '\n'
  if (node.matches('h1,h3,h4,p,div,section,header,li,tr,br,button')) return '\n' + text + '\n'
  return ' ' + text + ' '
}

export function rosterText(root: ShadowRoot | null, title: string, report: Report) {
  const { summary, cost } = report
  const sheet = root?.querySelector('.print-roster, #print-roster, .print-list, .print, article.sheet')
  if (sheet?.textContent?.trim()) {
    const text = sheet.matches('pre') ? sheet.textContent.trim()
      : readable(sheet).replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim()
    if (text) return title + '\n' + text
  }
  const lines = [summary.name, title, summary.description, cost && costText(cost)].filter(Boolean)
  // Card-based editors without a print sheet expose selectable roster entries.
  for (const section of root?.querySelectorAll('section') ?? []) {
    const cards = section.querySelectorAll('button[aria-pressed]:has(strong)')
    if (!cards.length) continue
    const heading = section.querySelector('h2')?.textContent
    if (heading) lines.push('', heading.trim())
    for (const card of cards) lines.push('• ' + readable(card).replace(/\s+/g, ' ').trim())
  }
  return lines.join('\n')
}

// Code fences preserve roster formatting and prevent accidental Discord mentions.
export function discordMessages(text: string) {
  const messages: string[] = []
  let rest = text.replaceAll('```', 'ˋˋˋ')
  const limit = 2000 - 8
  while (rest.length) {
    let end = rest.length
    if (end > limit) {
      end = rest.lastIndexOf('\n', limit)
      if (end < 1) end = limit
      if (/[\uD800-\uDBFF]/.test(rest[end - 1]!)) end--
    }
    messages.push('```\n' + rest.slice(0, end) + '\n```')
    rest = rest.slice(end).replace(/^\n/, '')
  }
  return messages
}
