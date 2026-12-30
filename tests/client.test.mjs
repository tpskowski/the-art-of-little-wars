import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { fixture } from './fixture.mjs'
import { startServer } from './server.mjs'
import { client, ApiError } from '../client/src/api.ts'
import { readBackupFile } from '../client/src/modules.ts'

// Use the application's File and HTTP adapters. Supply only the cookie jar
// and a prefix-stripping proxy that Node's fetch does not provide.
test('client uploads a File, resolves mounted assets and restores a JSON File through the API', async t => {
  const data = await mkdtemp(join(tmpdir(), 'lw-client-'))
  const server = await startServer(data)
  const fetch = globalThis.fetch
  const baseURI = server.base + 'prefix/'
  let session = ''
  globalThis.document = { baseURI }
  globalThis.fetch = async (url, options) => {
    assert.ok(url.startsWith(baseURI + 'api/v1/'))
    const headers = new Headers(options.headers)
    if (session) headers.set('Cookie', session)
    const response = await fetch(server.base + url.slice(baseURI.length), { ...options, headers })
    const cookie = response.headers.get('Set-Cookie')
    if (cookie) session = cookie.split(';')[0]
    return response
  }
  t.after(async () => {
    globalThis.fetch = fetch
    delete globalThis.document
    await server.stop()
    await rm(data, { recursive: true, force: true, maxRetries: 3 })
  })
  const account = await client().enter(true, 'author', 'test account password')
  let expired = false
  const api = client({ account, expired: () => { expired = true } })
  const archive = await fixture('1.0.0', { 'large.txt': randomBytes(2200000).toString('base64') })
  const file = new File([archive], 'fixture.lwmod', { type: 'application/octet-stream' })
  assert.ok(file.size > 2 * 1024 * 1024)
  const checked = await api.checkPackage(file)
  assert.equal(checked.installed, false)
  assert.deepEqual(await api.releases(), [])
  const release = await api.install(file, undefined, checked.digest)
  assert.equal(release.enabled, true)
  assert.equal(release.sourceFile, file.name)
  const { releases } = await api.index()
  assert.equal('sourceFile' in releases[0], false)
  assert.equal(releases[0].assetBase, 'assets/' + release.digest + '/')
  const edit = { document: { text: 'Hello' }, summary: { name: 'Hello' } }
  const saved = await api.create(release.digest, edit)
  const live = await api.open(saved.id)
  const next = await api.save(saved.id, live.revision, edit)
  await assert.rejects(() => api.save(saved.id, live.revision, edit), err => err instanceof ApiError && err.status === 412)
  assert.equal(next.revision, 2)
  const backup = await api.backup(saved.id)
  const json = new File([JSON.stringify(backup)], 'note.json', { type: 'application/json' })
  const preview = await readBackupFile(json, releases)
  assert.deepEqual(preview.document, edit.document)
  assert.equal(preview.release.digest, release.digest)
  const restored = await api.create(preview.release.digest, { ...edit, document: preview.document }, 'backup')
  assert.notEqual(restored.id, saved.id)
  assert.deepEqual((await api.open(restored.id)).document, live.document)
  await assert.rejects(() => readBackupFile(file, releases), /JSON backup/)
  await assert.rejects(() => readBackupFile(json, []), /unavailable/)
  await api.logout()
  await assert.rejects(() => api.index(), err => err.status === 401)
  assert.ok(expired)
})
