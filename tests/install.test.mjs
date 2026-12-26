import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { unzipSync, zipSync, strToU8 } from 'fflate'
import Ajv from 'ajv/dist/2020.js'
import backupSchema from '../sdk/backup.schema.json' with { type: 'json' }
import { fixture } from './fixture.mjs'
import { api, startServer } from './server.mjs'

const credentials = username => ({ username, password: 'test account password' })
const edit = text => ({ document: { text }, summary: { name: text, status: 'invalid' } })
const sha = data => createHash('sha256').update(data).digest('hex')

test('SDK validates and packages only public files reproducibly', async () => {
  const first = await fixture()
  assert.deepEqual(await fixture(), first)
  assert.notEqual(sha(await fixture('2.0.0')), sha(first))
  const files = unzipSync(first)
  const checks = JSON.parse(new TextDecoder().decode(files['checksums.json']))
  delete files['checksums.json']
  assert.deepEqual(checks, Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, sha(bytes)])))
  await assert.rejects(() => fixture('v1'), /Invalid manifest/)
  await assert.rejects(() => fixture('1.0.0', { 'ui/index.mjs': 'export const invalid = true' }), /mount/)
  await assert.rejects(() => fixture('1.0.0', { 'rules.mjs': 'import "./absent.mjs"' }), /absent/)
  await assert.rejects(() => fixture('1.0.0', {
    'rules.mjs': 'export const create = () => ({}), inspect = () => ({ summary: { name: "OK" }, status: "valid", findings: [null] })',
  }), /inspection result/)
  await assert.rejects(() => fixture('1.0.0', { 'NUL.txt': 'bad' }), /Unsafe/)
})

test('installation, release pinning, private revisions, concurrent writes and raw recovery', async t => {
  const data = await mkdtemp(join(tmpdir(), 'lw-host-'))
  let server = await startServer(data)
  t.after(async () => {
    await server.stop()
    await rm(data, { recursive: true, force: true, maxRetries: 3 })
  })
  const guest = api(server.base)
  const manager = await guest('setup', 'POST', credentials('manager'))
  const admin = api(server.base, manager.cookie)
  await admin('admin/accounts', 'POST', credentials('player'), 201)
  const user = await guest('login', 'POST', credentials('player'))
  const player = api(server.base, user.cookie)
  assert.deepEqual((await player('systems')).data, [])
  const archive = await fixture()
  const digest = sha(archive)
  const release = 'admin/releases/' + digest
  const asset = 'assets/' + digest + '/'
  const payload = { releaseDigest: digest, ...edit('A draft') }
  await player('admin/releases', 'POST', archive, 403)
  await guest('admin/releases', 'POST', archive, 401)
  const installed = (await admin('admin/releases', 'POST', archive)).data
  assert.equal(installed.digest, digest)
  assert.equal(installed.assetBase, asset)
  assert.equal(installed.enabled, false)
  assert.equal(installed.available, true)
  await player(asset + 'rules.mjs', 'GET', undefined, 404)
  await player('rosters', 'POST', payload, 409)
  await admin(release, 'PUT', { action: 'default' })
  assert.equal((await player('systems')).data[0].isDefault, true)
  await player(asset + 'manifest.json', 'GET', undefined, 404)
  await player(asset + 'checksums.json', 'GET', undefined, 404)
  await player(asset + 'private.txt', 'GET', undefined, 404)
  await guest(asset + 'rules.mjs', 'GET', undefined, 401)
  const code = await player(asset + 'rules.mjs')
  assert.match(code.headers.get('content-type'), /^text\/javascript/)
  assert.match(code.data, /function inspect/)
  assert.match((await player(asset + 'ui/style.css')).data, /steelblue/)
  await admin('admin/releases', 'POST', await fixture('1.0.0', { 'catalog.json': '{"changed":true}' }), 409)

  // Rebuild the checksum inventory so malformed inputs cannot fail on the checksum alone.
  const files = unzipSync(archive)
  delete files['checksums.json']
  function corrupt(extra) {
    const all = { ...files, ...extra }
    const checks = Object.fromEntries(Object.entries(all).map(([p, v]) => [p, sha(Array.isArray(v) ? v[0] : v)]))
    return zipSync({ ...all, 'checksums.json': strToU8(JSON.stringify(checks)) })
  }
  const badApi = JSON.parse(new TextDecoder().decode(files['manifest.json']))
  badApi.hostApi = 123
  const duplicate = Buffer.from(corrupt({ 'spare.mjs': strToU8('other') }))
  for (let i = duplicate.indexOf('spare.mjs'); i !== -1; i = duplicate.indexOf('spare.mjs', i + 1)) {
    duplicate.write('rules.mjs', i)
  }
  for (const bad of [
    strToU8('not a zip'), duplicate,
    corrupt({ '../escape.txt': strToU8('no') }), corrupt({ 'C:/foo.txt': strToU8('no') }),
    corrupt({ 'NUL.txt': strToU8('no') }), corrupt({ 'Rules.mjs': strToU8('no') }),
    corrupt({ 'rules.mjs/nested.txt': strToU8('no') }), corrupt({ 'catalog.json': strToU8('broken JSON') }),
    corrupt({ 'manifest.json': strToU8(JSON.stringify(badApi)) }),
    corrupt({ 'evil.txt': [strToU8('catalog.json'), { os: 3, attrs: 0xa1ff0000 }] }),
    corrupt({ 'too-large.txt': new Uint8Array(12 * 1024 * 1024 + 1) }),
    zipSync({ ...unzipSync(archive), 'rules.mjs': strToU8('tampered') }),
  ]) await admin('admin/releases', 'POST', bad, 422)
  assert.equal((await admin('admin/releases')).data.length, 1)
  assert.equal((await player(asset + 'rules.mjs')).data, code.data)
  await player('rosters', 'POST', { ...payload, owner: manager.data.id }, 422)
  await player('rosters', 'POST', { ...payload, document: [] }, 422)
  await player('rosters', 'POST', { ...payload, summary: { name: ' ' } }, 422)
  await player('rosters', 'POST', { ...payload, document: { big: 'x'.repeat(1024 * 1024) } }, 422)
  await player('rosters', 'POST', { ...payload, document: { big: 'x'.repeat(2 * 1024 * 1024) } }, 413)
  const created = await player('rosters', 'POST', payload, 201)
  assert.equal(created.headers.get('etag'), '"1"')
  const url = 'rosters/' + created.data.id
  assert.deepEqual((await admin('rosters')).data, [])
  for (const path of ['', '/backup', '/history']) await admin(url + path, 'GET', undefined, 404)
  await admin(url, 'PUT', edit('wrong account'), 404, 1)
  await admin(url, 'PATCH', { archived: true }, 404, 1)
  await admin(url + '/restore', 'POST', { revision: 1 }, 404, 1)
  await player(url, 'PUT', payload, 422, 1)
  await player(url, 'PUT', edit('no precondition'), 428)
  const race = await Promise.all(['one', 'two'].map(text => fetch(server.base + 'api/v1/' + url, {
    method: 'PUT', body: JSON.stringify(edit(text)),
    headers: { 'If-Match': '"1"', 'X-Little-Wars': '1', cookie: user.cookie, 'content-type': 'application/json' },
  })))
  assert.deepEqual(race.map(r => r.status).sort(), [200, 412])
  await Promise.all(race.map(r => r.text()))
  assert.equal((await player(url)).headers.get('etag'), '"2"')
  await player(url, 'PATCH', { archived: true }, 412, 1)
  await player(url, 'PATCH', { archived: true }, 200, 2)
  assert.equal((await player('rosters')).data[0].archived, true)
  await player(url, 'PATCH', { archived: false }, 200, 3)
  await player(url + '/restore', 'POST', { revision: 1 }, 412, 3)
  await player(url + '/restore', 'POST', { revision: 1 }, 200, 4)
  assert.equal((await player(url)).data.document.text, 'A draft')
  for (let i = 5; i < 17; i++) await player(url, 'PUT', edit('version ' + (i + 1)), 200, i)
  const history = (await player(url + '/history')).data
  assert.deepEqual(history.map(row => row.revision), Array.from({ length: 11 }, (_, i) => 17 - i))
  await player(url + '/restore', 'POST', { revision: 6 }, 404, 17)
  await player(url + '/restore', 'POST', { revision: 7 }, 200, 17)
  assert.equal((await player(url)).data.summary.name, 'version 7')

  const second = (await admin('admin/releases', 'POST', await fixture('2.0.0'))).data
  const release2 = 'admin/releases/' + second.digest
  await admin(release2, 'PUT', { action: 'default' })
  await player('rosters', 'POST', payload, 409)
  await player(url, 'PUT', edit('still version one'), 200, 18)
  assert.equal((await player(url)).data.release.digest, digest)
  await admin(release2, 'PUT', { action: 'retire' })
  assert.equal((await player('systems')).data.some(r => r.isDefault), false)
  await admin(release2, 'DELETE', undefined, 409)
  await admin(release2, 'PUT', { action: 'disable' })
  await admin(release2, 'DELETE', undefined, 204)
  await admin(release, 'PUT', { action: 'disable' })
  await admin(release, 'DELETE', undefined, 409)
  await player(asset + 'rules.mjs', 'GET', undefined, 404)
  await player(url, 'PUT', edit('disabled'), 409, 19)
  const backup = (await player(url + '/backup')).data
  assert.ok(new Ajv().compile(backupSchema)(backup))
  assert.equal(backup.document.text, 'still version one')
  await admin(release, 'PUT', { action: 'enable' })
  const dir = join(data, 'modules', digest)
  await writeFile(join(dir, 'rules.mjs'), 'damaged')
  await player(asset + 'rules.mjs', 'GET', undefined, 409)
  await admin('admin/releases', 'POST', archive)
  assert.equal((await player(asset + 'rules.mjs')).data, code.data)
  await rename(dir, join(data, 'lost'))
  assert.equal((await player('systems')).data[0].available, false)
  assert.deepEqual((await player(url + '/backup')).data, backup)
  await player(url, 'PUT', edit('missing'), 409, 19)
  await admin('admin/releases', 'POST', archive)
  await server.stop()
  server = await startServer(data)
  const again = api(server.base, (await api(server.base)('login', 'POST', credentials('player'))).cookie)
  const reopened = (await again(url)).data
  assert.equal(reopened.revision, 19)
  assert.deepEqual(reopened.document, backup.document)
  assert.equal(reopened.summary.status, 'invalid')
  const copy = await again('rosters', 'POST', { ...payload, source: 'backup', document: backup.document }, 201)
  assert.notEqual(copy.data.id, created.data.id)
  assert.equal((await again('rosters')).data.length, 2)
  assert.equal(sha(await readFile(join(dir, 'rules.mjs'))), sha(files['rules.mjs']))
})
