import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parseHTML } from 'linkedom'
import { configure, inspect } from './rules.mjs'
import { mount } from './ui/index.mjs'

const load = async path => JSON.parse(await readFile(new URL(path, import.meta.url)))
const catalog = await load('catalog.json')
const balanced = await load('../../tests/fixtures/little-wars/balanced.json')
configure(catalog)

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
