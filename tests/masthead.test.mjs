import assert from 'node:assert/strict'
import test from 'node:test'
import { parseHTML } from 'linkedom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { createServer } from 'vite'

test('the masthead follows the current game and list and restricts administration to the admin menu', async t => {
  const vite = await createServer({
    root: 'client', configFile: false, appType: 'custom',
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { Masthead } = await vite.ssrLoadModule('/src/Masthead.tsx')
  const { ThemePicker } = await vite.ssrLoadModule('/src/ThemePicker.tsx')
  const { WorkspaceContext, parseRoute } = await vite.ssrLoadModule('/src/workspace.ts')
  const { window, document } = parseHTML('<html><head></head><body><main></main></body></html>')
  Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true })
  window.HTMLElement.prototype.showModal = function () { this.open = true }
  window.HTMLElement.prototype.close = function () { this.open = false }
  const root = createRoot(document.querySelector('main'))
  t.after(async () => {
    await act(() => root.unmount())
    delete globalThis.window
    delete globalThis.document
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
  })
  const release = { id: 'sea', title: 'High Seas' }
  const index = {
    releases: [{ manifest: release, enabled: true, available: true }],
    lists: [{ id: 'north', release, summary: { name: 'Patrol' } }],
  }
  const visits = []
  let requestedTheme = false
  const render = (path, role = 'admin', activeName) => {
    const value = { index, account: { displayName: 'Sam', username: 'sam@example.org', role }, navigate: href => visits.push(href) }
    const route = parseRoute('https://example.test/library/' + path)
    return act(async () => root.render(h(WorkspaceContext.Provider, { value },
      h(Masthead, { route, current: 'light', activeName, openThemes: () => { requestedTheme = true } }))))
  }
  const click = selector => act(async () => document.querySelector(selector).click())
  const tabs = () => Array.from(document.querySelectorAll('nav a'), link => link.textContent.trim())
  const current = () => document.querySelector('nav [aria-current="page"]')?.textContent.trim()
  await render('')
  assert.deepEqual(tabs(), ['Home'])
  assert.equal(document.querySelector('nav svg'), null)
  assert.equal(current(), 'Home')
  assert.equal(document.querySelector('.wordmark').textContent, 'The Art of Little Wars')
  await render('sea')
  assert.deepEqual(tabs(), ['Home', 'High Seas'])
  assert.equal(current(), 'High Seas')
  assert.equal(document.querySelector('.wordmark').textContent, '')
  assert.ok(document.querySelector('.wordmark img'))
  await render('sea?list=north')
  assert.deepEqual(tabs(), ['Home', 'High Seas', 'Patrol'])
  assert.equal(current(), 'Patrol')
  await render('sea?list=north', 'admin', 'Renamed')
  assert.equal(current(), 'Renamed')
  assert.equal(document.title, 'Renamed')
  await click('nav a:nth-child(2)')
  assert.deepEqual(visits, ['./sea'])
  await render('#/systems/sea/lists/north?draft=copy')
  assert.equal(document.querySelector('nav a:last-child').getAttribute('href'), './sea?list=north&draft=copy')
  await click('.account-menu > button')
  await click('.account-options a')
  assert.equal(visits.at(-1), './#/admin')
  assert.equal(document.querySelector('.account-options'), null)
  await render('#/admin')
  assert.deepEqual(tabs(), ['Home'])
  assert.equal(current(), undefined)
  await render('#/admin', 'player')
  await click('.account-menu > button')
  assert.ok(document.querySelector('.account-options'))
  assert.doesNotMatch(document.body.textContent, /Administration/)
  const trigger = '.account-options button[aria-haspopup="dialog"]'
  assert.match(document.querySelector(trigger).textContent, /Theme.*Ivory/)
  await click(trigger)
  assert.equal(requestedTheme, true)
  assert.equal(document.querySelector('.account-options'), null)

  let saved = 'light', preview = saved
  const picker = () => act(async () => root.render(h(ThemePicker, {
    value: preview, preview: value => { preview = value },
    apply: () => { saved = preview }, close: () => { preview = saved },
  })))
  await picker()
  assert.equal(document.querySelector('dialog').open, true)
  const choices = [...document.querySelectorAll('dialog input[type=radio]')]
  assert.deepEqual(choices.map(input => input.value), ['light', 'dark', 'system'])
  assert.equal(choices[0].checked, true)
  await click('dialog input[value="dark"]')
  assert.equal(preview, 'dark')
  await picker()
  assert.equal(choices[1].checked, true)
  await click('dialog .secondary')
  assert.equal(preview, 'light')
  await picker()
  await click('dialog input[value="system"]')
  await picker()
  await click('dialog .primary')
  assert.equal(saved, 'system')
})
