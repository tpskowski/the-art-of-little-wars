import assert from 'node:assert/strict'
import test from 'node:test'
import { parseHTML } from 'linkedom'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('invited players choose only a name and password and legacy sign-in stays available', async t => {
  const vite = await createServer({
    root: 'client', configFile: false, appType: 'custom',
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { Credentials, registrationProblem } = await vite.ssrLoadModule('/src/ui.tsx')
  const emoji = '🦊'
  assert.match(registrationProblem('Sam', emoji.repeat(8)), /15 characters/)
  assert.match(registrationProblem('Sam', ' '.repeat(15)), /whitespace/)
  assert.equal(registrationProblem(emoji.repeat(48), emoji.repeat(15)), '')
  assert.match(registrationProblem(emoji.repeat(49), 'a'.repeat(15)), /display name/)
  assert.match(registrationProblem(emoji, 'a'.repeat(15)), /display name/)
  assert.equal(registrationProblem('Sam', emoji.repeat(128)), '')
  assert.match(registrationProblem('Sam', emoji.repeat(128) + 'a'), /512 UTF-8 bytes/)
  for (const kind of ['setup', 'player', 'login']) {
    const html = renderToStaticMarkup(createElement(Credentials, { kind }))
    const { document } = parseHTML(html)
    const inputs = [...document.querySelectorAll('input')]
    const login = kind === 'login'
    assert.deepEqual(inputs.map(input => input.name),
      login ? ['username', 'password'] : kind === 'setup' ? ['displayName', 'email', 'password'] : ['displayName', 'password'])
    assert.ok(inputs[0].hasAttribute('required'))
    assert.ok(inputs.at(-1).hasAttribute('required'))
    assert.equal(inputs[0].hasAttribute('maxLength'), false)
    assert.equal(inputs.at(-1).hasAttribute('minLength'), false)
    assert.equal(html.includes('at least 15 characters'), !login)
    if (kind === 'setup') {
      assert.equal(inputs[1].type, 'email')
      assert.equal(inputs[1].hasAttribute('required'), false)
    }
  }
})
