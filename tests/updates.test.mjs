import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rename, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { unzipSync } from 'fflate'
import { latestAvailable } from '../client/src/api.ts'
import { fixture } from './fixture.mjs'
import { api, startServer } from './server.mjs'

test('an update checks the original URL, verifies the reviewed bytes and preserves old lists', async t => {
  const data = await mkdtemp(join(tmpdir(), 'lw-updates-'))
  let archive = await fixture('1.9.0')
  const newer = await fixture('1.10.0')
  let transfers = 0
  let confirmations = 0
  const feed = createServer((req, res) => {
    assert.equal(req.headers.cookie, undefined)
    if (req.url === '/latest') return res.writeHead(302, { location: '/release.lwmod' }).end()
    if (req.url === '/redirect') return res.writeHead(302, { location: 'https://127.0.0.1/' }).end()
    if (req.url === '/huge') return res.writeHead(200, { 'content-length': 25 * 1024 * 1024 }).end()
    if (req.url === '/broken') return res.end('not a package')
    if (req.url === '/release.lwmod') {
      if (req.headers['if-none-match']) {
        assert.equal(req.headers['if-none-match'], '"initial"')
        confirmations++
        return res.writeHead(304, { etag: '"initial"' }).end()
      }
      transfers++
      if (transfers === 1) res.setHeader('etag', '"initial"')
      return res.end(archive)
    }
    res.writeHead(404).end()
  })
  feed.listen(0, '127.0.0.1')
  await once(feed, 'listening')
  const origin = 'http://127.0.0.1:' + feed.address().port
  const start = () => startServer(data, [], undefined, origin)
  let server
  t.after(async () => {
    feed.close()
    await server?.stop()
    await rm(data, { recursive: true, force: true, maxRetries: 3 })
  })
  server = await start()
  const credentials = { username: 'admin', password: 'test account password' }
  const login = async path => api(server.base, (await api(server.base)(path, 'POST', credentials)).cookie)
  let admin = await login('setup')
  const releases = 'admin/releases'
  const check = releases + '/check'
  const link = { url: origin + '/latest' }
  for (const url of ['invalid', 'file:///test.lwmod', 'http://example.org/test', 'https://127.0.0.1/test',
    'https://[::1]/', 'https://[::ffff:127.0.0.1]/', 'https://user:secret@example.org/',
    'https://169.254.169.254/', origin + '/redirect', origin + '/huge', origin + '/broken']) {
    await admin(releases, 'POST', { url }, 422)
  }
  await admin(check, 'POST', { url: origin + '/missing' }, 502)
  const preview = (await admin(check, 'POST', link)).data
  assert.equal(preview.manifest.version, '1.9.0')
  assert.deepEqual((await admin(releases)).data, [])
  const first = (await admin(releases + '?expected=' + preview.digest, 'POST', link)).data
  assert.equal(transfers, 1)
  assert.equal(confirmations, 1)
  assert.equal(first.sourceUrl, link.url)
  assert.ok(first.enabled)
  assert.equal('sourceUrl' in (await admin('systems')).data[0], false)
  const list = { releaseDigest: first.digest, document: { text: 'pinned' }, summary: { name: 'Pinned' } }
  const saved = (await admin('rosters', 'POST', list, 201)).data
  await server.stop()
  server = await start()
  admin = await login('login')
  const stored = { url: (await admin(releases)).data[0].sourceUrl }
  assert.deepEqual(stored, link)
  const update = '?update=' + first.digest
  assert.equal((await admin(check + update, 'POST', stored)).data.newer, false)
  await admin(releases + update, 'POST', stored, 409)
  for (const version of ['1.8.9', '1.9.0+build.2', '1.9.0-rc.1']) {
    const file = await fixture(version)
    assert.equal((await admin(check + update, 'POST', file)).data.newer, false)
    await admin(releases + update, 'POST', file, 409)
  }
  const manifest = JSON.parse(new TextDecoder().decode(unzipSync(newer)['manifest.json']))
  const wrong = await fixture('1.10.0', { 'manifest.json': JSON.stringify({ ...manifest, id: 'other' }) })
  await admin(check + update, 'POST', wrong, 409)
  await admin(releases + update, 'POST', wrong, 409)
  archive = newer
  const next = (await admin(check + update, 'POST', stored)).data
  assert.equal(next.installedVersion, '1.9.0')
  assert.equal(next.newer, true)
  const confirm = releases + update + '&expected=' + next.digest
  archive = await fixture('1.11.0')
  await admin(confirm, 'POST', stored, 409)
  assert.equal((await admin(releases)).data.length, 1)
  archive = newer
  const second = (await admin(confirm, 'POST', stored)).data
  assert.equal(second.sourceUrl, link.url)
  assert.equal(second.enabled, true)
  const systems = async () => (await admin('systems')).data
  const latest = async () => latestAvailable(await systems()).get('test-field')
  assert.equal((await latest()).digest, second.digest)
  assert.deepEqual((await systems()).map(r => r.manifest.version), ['1.10.0', '1.9.0'])
  assert.equal((await admin('rosters/' + saved.id)).data.release.digest, first.digest)
  await admin('rosters', 'POST', list, 409)
  await admin('rosters', 'POST', { ...list, source: 'copy' }, 201)
  await admin('rosters', 'POST', { ...list, releaseDigest: second.digest }, 201)
  await admin(releases + '/' + second.digest, 'PUT', { action: 'disable' })
  assert.equal((await latest()).digest, first.digest)
  await admin('rosters', 'POST', list, 201)
  await admin(releases + '/' + second.digest, 'PUT', { action: 'enable' })
  await rename(join(data, 'modules', second.digest), join(data, 'lost'))
  assert.equal((await latest()).digest, first.digest)
  await admin('rosters', 'POST', list, 201)
  const repair = (await admin(releases + '?file=repair.lwmod', 'POST', newer)).data
  assert.equal(repair.sourceUrl, link.url)
  assert.equal((await latest()).digest, second.digest)
  // A stale tab cannot install an intermediate version as an update.
  await admin(releases + update, 'POST', await fixture('1.10.0-rc.10'), 409)
  const manual = await fixture('2.0.0-rc.10')
  const third = (await admin(releases + update + '&file=manual.lwmod', 'POST', manual)).data
  assert.equal(third.sourceFile, 'manual.lwmod')
  assert.equal(third.sourceUrl, undefined)
  await admin(releases + update, 'POST', await fixture('2.0.0-rc.9'), 409)
  assert.equal((await latest()).digest, third.digest)
})
