import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('the editor theme guide covers the host properties and both modes define their colours', async () => {
  const css = await readFile('client/src/base.css', 'utf8')
  const guide = (await readFile('sdk/README.md', 'utf8')).split('## Editor theme')[1].split('## Subsystems')[0]
  const published = Array.from(css.matchAll(/--alw-([\w-]+):/g), match => match[1])
  const documented = Array.from(guide.matchAll(/--alw-([\w-]+)/g), match => match[1])
  assert.deepEqual(new Set(published), new Set(documented))
  for (const mode of ['light', 'dark']) {
    const palette = css.split('[data-sample="' + mode + '"] {')[1].split('}')[0]
    for (const name of ['paper', 'paper-raised', 'paper-low', 'ink', 'rule', 'accent', 'accent-ink', 'binding', 'brass']) {
      assert.ok(palette.includes('--' + name + ':'), mode + ' ' + name)
      assert.ok(css.includes('--alw-' + name + ': var(--' + name + ')'))
    }
  }
})
