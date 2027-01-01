import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { api, startServer } from './server.mjs'
import { packDirectory } from '../sdk/pack.mjs'
import { inspect, readBackup, summarize } from '../client/src/modules.ts'

const credentials = username => ({ username, password: 'test account password' })

async function login(server, name) {
  const { cookie } = await api(server.base)('login', 'POST', credentials(name))
  return api(server.base, cookie)
}

test('sample release, player edits, restart, exact backup restore, disabled downloads and one-time demo seed', async t => {
  const data = await mkdtemp(join(tmpdir(), 'lw-demo-'))
  const packageFile = join(data, 'little-wars.lwmod')
  const archive = await packDirectory('modules/little-wars')
  await writeFile(packageFile, archive)
  let server = await startServer(data)
  t.after(async () => {
    await server.stop()
    await rm(data, { recursive: true, force: true, maxRetries: 3 })
  })
  const admin = api(server.base, (await api(server.base)('setup', 'POST', credentials('manager'))).cookie)
  await admin('admin/accounts', 'POST', { ...credentials('player'), email: 'player@example.org' }, 201)
  const player = await login(server, 'player@example.org')
  const { data: release } = await admin('admin/releases', 'POST', archive)
  const { manifest, digest } = release
  const releaseURL = 'admin/releases/' + digest
  assert.ok(release.enabled)
  assert.equal(release.hasCard, true)
  assert.equal(release.hasBanner, false)
  assert.equal((await player('systems')).data[0].hasCard, true)
  const assets = 'assets/' + digest + '/'
  assert.equal((await player(assets + 'assets/library/card.jpg')).headers.get('content-type'), 'image/jpeg')
  // Act as a client. Execute only the test author’s packaged rules, in this test process.
  const { data: code } = await player(assets + manifest.rules)
  const rules = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
  const catalog = (await player(assets + manifest.catalog)).data
  rules.configure(catalog)
  for (const piece of catalog.pieces) {
    const response = await player(assets + piece.image)
    assert.equal(response.headers.get('content-type'), 'image/svg+xml')
    assert.match(response.data, /<svg/)
  }
  assert.match((await player(assets + manifest.ui)).data, /function mount/)
  assert.match((await player(assets + manifest.styles)).data, /@media print/)
  await player(assets + 'rules.test.mjs', 'GET', undefined, 404)
  const edit = document => ({ document, summary: summarize(inspect(rules, document)) })
  assert.deepEqual(manifest.examples ?? [], [])
  await player(assets + 'examples/balanced.json', 'GET', undefined, 404)
  const balanced = JSON.parse(await readFile('tests/fixtures/little-wars/balanced.json'))
  const roster = await player('rosters', 'POST', { releaseDigest: digest, ...edit(balanced) }, 201)
  const url = 'rosters/' + roster.data.id
  const extra = edit({ ...balanced, cavalry: balanced.cavalry + 1 })
  assert.equal(extra.summary.cost.total, 303)
  await player(url, 'PUT', extra, 200, 1)
  await server.stop()
  server = await startServer(data)
  const returning = await login(server, 'player@example.org')
  const loaded = (await returning(url)).data
  assert.equal(loaded.summary.status, 'invalid')
  assert.equal(loaded.document.cavalry, 41)
  assert.equal(inspect(rules, loaded.document).cost.total, 303)
  await returning(url, 'PUT', edit({ ...loaded.document, cavalry: 40 }), 200, loaded.revision)
  const backup = (await returning(url + '/backup')).data
  const enabled = (await returning('systems')).data
  const restored = readBackup(backup, enabled)
  assert.equal(inspect(rules, restored.document).cost.total, 300)
  const copy = (await returning('rosters', 'POST', {
    releaseDigest: restored.release.digest, source: 'backup', ...edit(restored.document),
  }, 201)).data
  assert.notEqual(copy.id, roster.data.id)
  const manager = await login(server, 'manager')
  await manager(releaseURL, 'PUT', { action: 'disable' })
  for (const id of [copy.id, roster.data.id]) {
    const download = await returning('rosters/' + id + '/backup')
    assert.deepEqual(download.data, backup)
  }
  await server.stop()

  const demo = join(data, 'separate-demo')
  server = await startServer(demo, ['--demo', packageFile])
  const first = api(server.base, (await api(server.base)('setup', 'POST', credentials('manager'))).cookie)
  const seeded = (await first('systems')).data
  assert.equal(seeded.length, 1)
  assert.equal(seeded[0].digest, digest)
  assert.ok(seeded[0].enabled)
  await first(releaseURL, 'PUT', { action: 'disable' })
  await first(releaseURL, 'DELETE', undefined, 204)
  await server.stop()
  server = await startServer(demo, ['--demo', packageFile])
  const again = await login(server, 'manager')
  assert.deepEqual((await again('admin/releases')).data, [])
})
