import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { PrintDialog } from '../client/src/PrintDialog.tsx'
import { printSettings, renderSheet } from '../client/src/printing.ts'
import helpers from '../sdk/print.css?inline'
import '../client/src/workspace.css'

const printing = {
  layouts: [{ id: 'full', title: 'Full' }, { id: 'short', title: 'Short' }, { id: 'broken', title: 'Broken' }],
  render(root, snapshot, settings) {
    if (settings.layout === 'broken') throw Error('Deliberate failure')
    for (let i = 0; i < (settings.layout === 'full' ? 3 : 1); i++) {
      const section = root.ownerDocument.createElement('section')
      if (i) section.className = 'alw-print-break'
      section.textContent = snapshot.report.summary.name + ' ' + (i + 1)
      root.append(section)
    }
  },
}
const source = {
  printing, stylesheet: 'data:text/css,main%7Bcolor:black%7D',
  snapshot: { report: { summary: { name: 'Test army' } } },
}
const find = selector => document.querySelector(selector)
async function waitFor(check) {
  for (let i = 0; i < 200; i++) {
    if (check()) return
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw Error('Timed out waiting for ' + check)
}

async function run() {
  if (location.hash === '#sheet') {
    const settings = printSettings(printing, 'full')
    settings.paper = 'A5'
    await renderSheet(document, source, settings, new AbortController().signal, helpers)
    return
  }
  // A native print command must never expose these four fallback pages.
  const app = document.createElement('div')
  document.body.append(app)
  for (let i = 0; i < 4; i++) {
    const block = document.createElement('div')
    block.textContent = 'Private fallback'
    if (i) block.style.breakBefore = 'page'
    document.body.append(block)
  }
  const key = 'print-test'
  const stored = () => localStorage.getItem('lw:' + key)
  createRoot(app).render(createElement(PrintDialog, { source, storageKey: key, close() {} }))
  const select = id => {
    const layout = find('select')
    layout.value = id
    layout.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const ready = id => find('.primary:enabled') && stored() === id
  await waitFor(() => ready('full'))
  select('short')
  await waitFor(() => ready('short'))
  select('broken')
  await waitFor(() => find('[role=alert]'))
  if (stored() !== 'short' || !find('.primary:disabled')) throw Error('Failed preview was committed')
  find('.text-button').click()
  await waitFor(() => ready('full'))
  const frame = find('iframe').contentWindow
  if (frame.document.querySelectorAll('section').length !== 3) throw Error('Reset did not restore the first layout')
  let calls = 0
  frame.print = () => calls++
  find('.primary').click()
  window.dispatchEvent(new KeyboardEvent('keydown', { ctrlKey: true, key: 'p' }))
  if (calls !== 2) throw Error('Print action bypassed the preview')
}
run().then(() => { document.body.dataset.printTest = 'passed' })
  .catch(err => { document.body.dataset.printTest = String(err) })
