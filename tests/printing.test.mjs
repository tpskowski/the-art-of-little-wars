import assert from 'node:assert/strict'
import test from 'node:test'
import { parseHTML } from 'linkedom'
import { checkPrinting } from '../sdk/printing.ts'
import { pageStyle, printSettings, renderSheet } from '../client/src/printing.ts'
import { fixture } from './fixture.mjs'
import { inspectArchive } from '../sdk/tools/archive.mjs'

const layouts = [{ id: 'full', title: 'Roster' }, { id: 'cards', title: 'Unit cards' }]
const options = [
  { id: 'notes', title: 'Notes', type: 'checkbox', default: false, layouts: ['full'] },
  { id: 'order', title: 'Order', type: 'select', choices: [
    { id: 'name', title: 'Name' }, { id: 'cost', title: 'Cost' },
  ], default: 'name' },
]
const printing = { layouts, options, render() {} }

test('static review flags print styles that cannot activate without the capability', async () => {
  const archive = await fixture('1.0.0', { 'ui/style.css': 'main[data-alw-print] { color: var(--ink); }' })
  const tips = []
  inspectArchive(archive, 'test-field', '1.0.0', undefined, tip => tips.push(tip))
  assert.ok(tips.some(tip => tip.includes('Declare the print capability')))
})

test('the packer accepts stylesheet-only releases and validates optional print exports', async () => {
  const files = {
    'manifest.json': JSON.stringify({
      id: 'test-field', title: 'Test field', version: '1.0.0', hostApi: 1, documentSchema: 1,
      catalog: 'catalog.json', rules: 'rules.mjs', ui: 'ui/index.mjs', styles: 'ui/style.css',
      labels: { singular: 'note', plural: 'notes', count: 'entries' }, capabilities: ['print'],
    }),
    'ui/style.css': '@media print { input { display: none } }',
  }
  await fixture('1.0.0', files)
  files['ui/index.mjs'] = 'export function mount() {}\nexport const printing = { layouts: [], render() {} }'
  await assert.rejects(fixture('1.0.0', files), /print choices/)
  files['ui/index.mjs'] = files['ui/index.mjs'].replace('[]', JSON.stringify(layouts))
  await fixture('1.0.0', files)
})

test('print definitions require stable IDs, valid defaults and known layouts', () => {
  checkPrinting(printing)
  checkPrinting({ layouts, render() {} })
  for (const invalid of [
    { render: null }, { layouts: [] }, { layouts: [...layouts, layouts[0]] },
    { options: [...options, options[0]] }, { options: [{ ...options[0], layouts: ['gone'] }] },
    { options: [{ ...options[1], default: 'missing' }] }, { options: [{ ...options[0], default: 1 }] },
  ]) assert.throws(() => checkPrinting({ ...printing, ...invalid }))
})

test('stored print preferences survive compatible upgrades and discard retired or malformed choices', () => {
  const saved = JSON.stringify({ paper: 'Letter', orientation: 'landscape', colour: 'toString',
    margin: ['wide'], options: { notes: true, order: 'cost', unused: true } })
  const full = printSettings(printing, 'full', saved)
  assert.deepEqual(full.options, { notes: true, order: 'cost' })
  assert.equal(full.colour, 'colour')
  assert.equal(full.margin, 'normal')
  assert.deepEqual(printSettings(printing, 'cards', saved).options, { order: 'cost' })
  const reset = printSettings(printing, 'missing', '{"options":{"order":"old","notes":"yes"}}')
  assert.deepEqual(reset, printSettings(printing, 'full', 'broken'))
  assert.deepEqual(reset.options, { notes: false, order: 'name' })
  assert.equal(printSettings(undefined, 'cards').layout, 'summary')
  const { width, height, css } = pageStyle(full)
  assert.equal(width, 279.4)
  assert.equal(height, 215.9)
  assert.match(css, /@page \{ size: 279.4mm 215.9mm; margin: 15mm;/)
})

function sheet() {
  const { document } = parseHTML('<html><head></head><body></body></html>')
  Object.defineProperty(document, 'fonts', { value: { ready: Promise.resolve() } })
  Object.defineProperty(document, 'images', { value: [] })
  return document
}
const snapshot = { document: { name: 'Original' }, report: { summary: { name: 'Original' } } }

test('summary renders roster text literally and never interprets markup', async () => {
  const doc = sheet()
  const summary = '<img src="unknown">\nTest roster'
  await renderSheet(doc, { snapshot, summary }, printSettings(undefined, ''), new AbortController().signal)
  assert.equal(doc.querySelector('pre').textContent, summary)
  assert.equal(doc.querySelector('img'), null)
})

test('missing illustrations leave the roster and meaningful alternative text printable', async () => {
  const doc = sheet()
  const source = { snapshot, stylesheet: '/game.css', printing: { ...printing, render(root) {
    root.textContent = 'Roster'
    for (const alt of ['', 'Banner']) {
      const img = doc.createElement('img')
      img.alt = alt
      img.decode = async () => { throw Error('Missing file') }
      doc.images.push(img)
      root.append(img)
    }
  } } }
  const ready = renderSheet(doc, source, printSettings(printing, 'full'), new AbortController().signal)
  doc.querySelector('link').onload()
  assert.equal(await ready, true)
  assert.equal(doc.querySelector('img'), null)
  assert.equal(doc.querySelector('main').textContent, 'RosterBanner')
})

test('the renderer receives copies, waits for styles and skips cancelled jobs', async () => {
  const settings = printSettings(printing, 'full')
  let calls = 0
  const source = { snapshot, stylesheet: '/game.css', printing: { ...printing, async render(root, copy, prefs) {
    calls++
    copy.document.name = 'Changed'
    prefs.options.notes = true
    root.textContent = 'Game sheet'
  } } }
  for (const cancel of [true, false]) {
    const doc = sheet()
    const controller = new AbortController()
    const ready = renderSheet(doc, source, settings, controller.signal)
    if (cancel) controller.abort()
    doc.querySelector('link').onload()
    if (cancel) await assert.rejects(ready, { name: 'AbortError' })
    else {
      await ready
      assert.equal(doc.querySelector('main').textContent, 'Game sheet')
    }
  }
  assert.equal(calls, 1)
  assert.equal(snapshot.document.name, 'Original')
  assert.equal(settings.options.notes, false)
})
