import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseHTML } from 'linkedom'
import { mountEditorFooter } from '../client/src/editorFooter.ts'

test('editor footer follows rail redraws and returns to the bottom on narrow layouts', async t => {
  const { window, document } = parseHTML('<main></main>')
  let resized
  globalThis.document = document
  globalThis.MutationObserver = window.MutationObserver
  globalThis.ResizeObserver = class {
    constructor(callback) { resized = callback }
    observe() {}
    disconnect() { resized = null }
  }
  t.after(() => {
    delete globalThis.document
    delete globalThis.MutationObserver
    delete globalThis.ResizeObserver
  })
  const shadow = document.querySelector('main').attachShadow({ mode: 'open' })
  const root = document.createElement('div')
  shadow.append(root)
  const dispose = mountEditorFooter(shadow, root)
  const slot = shadow.querySelector('slot')
  assert.equal(slot.parentNode, shadow)
  root.getBoundingClientRect = () => ({ left: 0, width: 1000 })
  root.innerHTML = '<aside id="sidebar"></aside>'
  const rail = root.firstElementChild
  rail.getBoundingClientRect = () => ({ left: 0, width: 240 })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(slot.parentNode, rail)
  rail.innerHTML = '<section>Updated</section>'
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(rail.lastElementChild, slot)
  rail.getBoundingClientRect = root.getBoundingClientRect
  resized()
  assert.equal(slot.parentNode, shadow)
  dispose()
  assert.equal(resized, null)
  assert.equal(shadow.querySelector('slot'), null)
})
