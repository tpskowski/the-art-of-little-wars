import assert from 'node:assert/strict'
import { create, inspect } from '../src/rules.mjs'
import { mount } from '../src/ui.mjs'

// Adapt this scenario when the starter editor changes.
export function scenario(root) {
  const initial = create({})
  let edited
  const snapshot = { document: initial, report: inspect(initial), settings: {}, theme: 'light', saveStatus: 'saved' }
  const editor = mount(root, { snapshot, change(next) { edited = next } })
  try {
    const input = root.querySelector('input')
    input.value = 'The Guard'
    input.dispatchEvent(new Event('input'))
    assert.equal(edited.name, 'The Guard')
    editor.update({ ...snapshot, document: edited, report: inspect(edited) })
    return { initial, edited, inspect }
  } finally {
    editor.dispose()
  }
}
