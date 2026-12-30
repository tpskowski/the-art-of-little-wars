import assert from 'node:assert/strict'
import test from 'node:test'
import { parseHTML } from 'linkedom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { createServer } from 'vite'

test('administrator reviews recovery points and confirms a separate recovery', async t => {
  const vite = await createServer({
    root: 'client', configFile: false, appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { Admin } = await vite.ssrLoadModule('/src/Admin.tsx')
  const { WorkspaceContext, parseRoute } = await vite.ssrLoadModule('/src/workspace.ts')
  const route = parseRoute('https://example.test/club/#/admin/backups')
  assert.ok(route.admin && route.backups)
  const { window, document } = parseHTML('<html><body><main></main></body></html>')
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
  const entry = { id: 'point', file: 'point.alwbackup.zip.enc', verified: true, encrypted: true,
    reason: 'upgrade', version: '0.1.23', created: '2026-01-01T01:02:03Z',
    alw: { systems: [], counts: { accounts: 2, rosters: 7, revisions: 10, migrationReports: 1 } } }
  const calls = []
  let stale = true
  const api = {
    backups: async () => ({ entries: [entry], healthy: !stale, stale, keep: 7, keyConfigured: true }),
    manageBackup: async (...args) => {
      calls.push(args)
      return args[0] === 'recover' ? { recovery: 'separate' } : entry
    },
  }
  const click = selector => act(async () => document.querySelector(selector).click())
  await act(async () => root.render(h(WorkspaceContext.Provider, { value: { api } }, h(Admin, route))))
  assert.match(document.body.textContent, /No verified recovery point within the configured age limit/)
  stale = false
  await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Refresh').click())
  assert.match(document.body.textContent, /Verified recovery point available/)
  await click('.release-row button')
  assert.match(document.querySelector('dialog').textContent, /7 lists/)
  await click('dialog [aria-label="Close"]')
  await click('.release-row button:last-child')
  await click('dialog .secondary')
  assert.equal(calls.length, 1)
  await click('.release-row button:last-child')
  await click('dialog .primary')
  assert.deepEqual(calls.at(-1), ['recover', 'point', 'point'])
  assert.ok(document.querySelector('dialog').textContent.includes('.alw-control/recovered/separate'))
})
