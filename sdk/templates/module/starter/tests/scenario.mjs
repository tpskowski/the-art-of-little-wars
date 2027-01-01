import assert from 'node:assert/strict'
import { create, inspect } from '../src/rules.mjs'
import { mount, printing } from '../src/ui.mjs'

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
    const next = { ...snapshot, document: edited, report: inspect(edited) }
    editor.update(next)
    assert.equal(root.querySelector('.print-title').textContent, 'The Guard')
    const sheet = root.ownerDocument.createElement('main')
    printing.render(sheet, next, { options: { findings: false } })
    assert.equal(sheet.querySelector('h1').textContent, 'The Guard')
    sheet.replaceChildren()
    printing.render(sheet, snapshot, { options: { findings: true } })
    assert.equal(sheet.querySelector('p').textContent, snapshot.report.findings[0].message)
    return { initial, edited, inspect }
  } finally {
    editor.dispose()
  }
}
