import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parseHTML } from 'linkedom'
import { configure, inspect } from './rules.mjs'
import { mount, printing } from './ui/index.mjs'

const load = async path => JSON.parse(await readFile(new URL(path, import.meta.url)))
const catalog = await load('catalog.json')
const balanced = await load('../../tests/fixtures/little-wars/balanced.json')
configure(catalog)

test('configurable sheets agree on half points, preserve names and honour layout choices', async () => {
  const force = { ...balanced, name: '<b>Guard</b>', cavalry: 41 }
  async function render(layout, options, colour = 'colour', doc = force, asset = path => 'https://example.test/prefix/' + path) {
    const { document } = parseHTML('<html><body><main></main></body></html>')
    const root = document.querySelector('main')
    await printing.render(root, { document: doc, report: inspect(doc) }, { layout, options, colour }, {
      catalog, asset, signal: new AbortController().signal,
    })
    assert.equal(root.querySelector('h1').textContent, doc.name)
    assert.equal(root.querySelector('b'), null)
    assert.equal(root.querySelectorAll('tbody tr').length, 3)
    assert.match(root.textContent, /151½ \/ 150 points/)
    assert.match(root.textContent, /1½ points over budget/)
    assert.match(root.querySelector('tbody tr:nth-child(2) td:last-child').textContent, /61½/)
    return root
  }
  const options = { figures: true, time: true, guidance: 'all' }
  const muster = await render('muster', options)
  assert.equal(muster.querySelectorAll('img').length, 3)
  assert.match(muster.querySelector('img').src, /prefix\/assets\/Infantry.svg/)
  assert.match(muster.textContent, /6m 22s/)
  assert.match(muster.textContent, /Each gun needs 4/)
  assert.match(muster.textContent, /Remove 1½ points/)
  const compact = await render('compact', { time: false, guidance: 'none' })
  assert.equal(compact.querySelector('img, .alw-print-card'), null)
  assert.doesNotMatch(compact.textContent, /move time|Each/)
  const ink = await render('muster', options, 'ink-saving', { ...force, side: 'blue' })
  assert.equal(ink.dataset.side, 'blue')
  assert.equal(ink.querySelector('img'), null)
  const missing = await render('muster', options, 'colour', { ...force, side: 'blue' }, () => 'data:invalid')
  assert.match(missing.textContent, /Infantry/)
  assert.equal(missing.querySelector('img').hasAttribute('src'), false)
})

// A DOM-only unit test for the module's public mount/update/dispose contract.
// No renderer or host internals are required.
test('the ledger, parade and print sheet render the same force after edits and undo', t => {
  const { document, Event } = parseHTML('<html><body><main></main></body></html>')
  globalThis.document = document
  globalThis.window = { scrollTo() {} }
  t.after(() => { delete globalThis.document; delete globalThis.window })
  const root = document.querySelector('main')
  let state = { document: balanced, report: inspect(balanced), theme: 'light', settings: {}, saveStatus: 'saved' }
  const editor = mount(root, {
    get snapshot() { return state },
    catalog,
    asset: () => 'data:image/svg+xml,%3Csvg/%3E',
    change(next) {
      state = { ...state, document: next, report: inspect(next) }
      editor.update(state)
    },
    setSettings(settings) {
      state = { ...state, settings }
      editor.update(state)
    },
  })
  const one = selector => root.querySelector(selector)
  const count = id => root.querySelectorAll('[data-ranks-for="' + id + '"] img').length
  const change = (selector, value) => {
    const input = one(selector)
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  assert.equal(one('.ledger [data-total]').textContent, '150')
  one('[data-action="parade"]').click()
  assert.equal(state.settings.layout, 'parade')
  assert.deepEqual(catalog.pieces.map(p => count(p.id)), [60, 40, 3])
  one('.parade [aria-label="Add cavalry"]').click()
  assert.equal(count('cavalry'), 41)
  for (const view of ['.parade', '.ledger', '.sheet']) {
    assert.equal(one(view + ' [data-total]').textContent, '151½')
    assert.match(one(view + ' [data-status]').textContent, /over budget/)
  }
  state = { ...state, document: balanced, report: inspect(balanced) }
  editor.update(state)
  assert.equal(count('cavalry'), 40)
  one('[data-action="ledger"]').click()
  for (const bad of ['-1', '2.5', 'abc', '123456']) {
    change('.ledger [aria-label="Infantry quantity"]', bad)
    assert.equal(one('.input-error').hidden, false)
    assert.equal(one('.ledger [data-total]').textContent, '150')
  }
  change('.ledger [aria-label="Infantry quantity"]', '59')
  assert.equal(one('.input-error').hidden, true)
  assert.equal(one('.sheet [data-total]').textContent, '149')
  one('[data-action="side"]').click()
  assert.equal(state.document.side, 'blue')
  change('.name', '<b>force</b>')
  assert.equal(one('.sheet-name').textContent, '<b>force</b>')
  assert.equal(one('.sheet-name b'), null)
  one('.ledger .open-sheet').click()
  assert.equal(one('.muster').hidden, false)
  assert.equal(one('.workbench').hidden, true)
  editor.dispose()
  assert.equal(root.children.length, 0)
})
