import assert from 'node:assert/strict'
import test from 'node:test'
import { parseHTML } from 'linkedom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { createServer } from 'vite'

test('installation progress, version history, permanent deletion and direct blank list creation', async t => {
  const vite = await createServer({
    plugins: [{
      name: 'blank-list-fixture', enforce: 'pre',
      resolveId(id, importer) {
        if (id === './modules.ts' && importer?.endsWith('/Library.tsx')) return '\0virtual:blank-list'
      },
      load(id) {
        if (id === '\0virtual:blank-list') return `
          export * from '/src/modules.ts'
          export async function loadModule(release) {
            return { release, asset: path => '/demo/' + path, rules: {
              subsystems: release.manifest.id === 'other' ? [
                { id: 'field', title: 'Field', card: 'field.jpg' }, { id: 'siege', title: 'Siege' }
              ] : undefined,
              create: setup => ({ units: [], ...setup }),
              inspect: () => ({ summary: { name: 'Untitled' }, status: 'incomplete', findings: [] })
            } }
          }
        `
      },
    }],
    root: 'client', configFile: false, appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { PackageDialog } = await vite.ssrLoadModule('/src/PackageDialog.tsx')
  const { VersionHistory, Library } = await vite.ssrLoadModule('/src/Library.tsx')
  const { WorkspaceContext } = await vite.ssrLoadModule('/src/workspace.ts')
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
  const release = { manifest: { title: 'Demo', id: 'demo', version: '1.0.0' }, digest: 'old', sourceUrl: 'https://example.org/demo.lwmod' }
  const next = { ...release, manifest: { ...release.manifest, version: '2.0.0' }, enabled: true, available: true, digest: 'new' }
  const pending = Promise.withResolvers()
  let done = false
  const value = {
    account: { id: 'a' }, notify() {}, index: { releases: [next] },
    api: {
      checkPackage: async () => ({ ...next, newer: true, automatic: true, listCount: 7, archivedCount: 2 }),
      progress: async () => ({ total: 7, completed: 3, archived: 2, done: false }),
      install: () => pending.promise,
      versions: async () => [{ version: '2.0.0', notes: 'New rules' }, { version: '1.0.0', notes: 'Original rules' }],
    },
  }
  const render = child => act(async () => root.render(h(WorkspaceContext.Provider, { value }, child)))
  await render(h(PackageDialog, { release, close() {}, done() { done = true } }))
  assert.match(document.body.textContent, /Lists to update · 7/)
  assert.doesNotMatch(document.body.textContent, /archived/i)
  await act(async () => { document.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true })) })
  const bar = document.querySelector('progress')
  assert.equal(bar.getAttribute('max'), '7')
  assert.equal(bar.getAttribute('value'), '3')
  await act(async () => pending.resolve(next))
  assert.ok(done)
  value.api.checkPackage = async () => ({ ...next, installed: true, enabled: false, automatic: false, listCount: 0 })
  await render(h(PackageDialog, { key: 'disabled', release: next, close() {}, done() {} }))
  assert.match(document.body.textContent, /This release is disabled/)
  assert.doesNotMatch(document.body.textContent, /Update remaining lists|Lists to update/)
  await render(h(VersionHistory, { system: 'demo' }))
  assert.match(document.body.textContent, /v2.0.0 · CurrentNew rules/)
  assert.match(document.body.textContent, /v1.0.0Original rules/)

  const item = { id: 'abc', revision: 2, release: { ...release.manifest, digest: release.digest },
    summary: { name: 'North' }, updatedAt: 1 }
  const deleted = []
  value.api.deleteList = async entry => deleted.push(entry)
  next.manifest.capabilities = ['auto-migrate']
  value.index.releases.push({ ...release, enabled: true, available: true })
  value.index.lists = [item]
  value.queues = new Map()
  value.drafts = []
  value.refresh = () => {}
  next.manifest.labels = { singular: 'army', plural: 'armies' }
  await render(h(Library, { all: true }))
  assert.match(document.body.textContent, /Earlier version · v1\.0\.0 · Keep, download or delete/)
  const click = selector => act(async () => document.querySelector(selector).click())
  await click('[aria-label="Delete North"]')
  assert.match(document.querySelector('dialog').textContent, /North.*all its saved revisions.*cannot be undone/)
  await click('dialog .secondary')
  assert.equal(document.querySelector('dialog'), null)
  assert.deepEqual(deleted, [])
  await click('[aria-label="Delete North"]')
  await click('dialog .primary')
  assert.deepEqual(deleted, [item])
  const created = []
  const opened = []
  value.api.create = async (...args) => { created.push(args); return { id: 'fresh' } }
  value.navigate = url => opened.push(url)
  next.manifest.examples = ['examples/sample.json']
  value.index = { releases: [next], lists: [] }
  await render(h(Library, { key: 'game', system: 'demo' }))
  assert.doesNotMatch(document.body.textContent, /Browse example/)
  await click('.library .primary')
  assert.equal(document.querySelector('dialog'), null)
  assert.equal(created.length, 1, document.body.textContent)
  assert.deepEqual(created[0][1].document, { units: [] })
  assert.equal(created[0][2], 'new')
  assert.deepEqual(opened, ['./demo?list=fresh'])
  value.index = { releases: [next, { ...next, digest: 'other', manifest: { ...next.manifest, id: 'other' } }], lists: [] }
  await render(h(Library, { key: 'home' }))
  assert.equal(document.querySelector('.library .page-heading'), null)
  assert.equal(document.querySelector('.library .primary'), null)
  await render(h(Library, { key: 'all', all: true }))
  await click('.library .primary')
  assert.match(document.querySelector('dialog').textContent, /Choose a game/)
  await click('dialog .choices button')
  assert.equal(created.length, 2)
  assert.equal(document.querySelector('dialog'), null)

  await click('.library .primary')
  await click('dialog .choices button:last-child')
  assert.equal(created.length, 2)
  assert.equal(document.querySelector('dialog .subsystem-cards img').getAttribute('src'), '/demo/field.jpg')
  assert.match(document.querySelector('dialog').textContent, /Choose a game type.*Siege/)
  await click('dialog [aria-label="Close"]')
  assert.equal(document.querySelector('dialog'), null)
  assert.equal(created.length, 2)
  await render(h(Library, { key: 'other', system: 'other' }))
  await click('.library .primary')
  await click('dialog .subsystem-cards li:last-child button')
  assert.equal(document.querySelector('dialog'), null)
  assert.equal(created.length, 3)
  assert.equal(created[2][0], 'other')
  assert.deepEqual(created[2][1].document, { units: [], subsystem: 'siege' })
  assert.equal(opened.at(-1), './other?list=fresh')
})
