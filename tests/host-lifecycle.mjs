import assert from 'node:assert/strict'
import { fixture } from './fixture.mjs'
import { api } from './server.mjs'
import pkg from '../package.json' with { type: 'json' }

// Run the same API and worker checks on a native host and on the final image.
export async function exerciseLibrary(base, credentials, restart, recreate) {
  const anonymous = api(base)
  const health = (await anonymous('health')).data
  assert.equal(health.status, 'ok')
  assert.equal(health.hostApi, 1)
  assert.equal(health.version, pkg.version)
  assert.equal(health.build, process.env.ALW_BUILD_REVISION || 'unknown')
  assert.equal((await anonymous('session')).data.needsSetup, false)
  await anonymous('systems', 'GET', undefined, 401)
  await anonymous('setup', 'POST', credentials, 409)
  const { data: account, cookie } = await anonymous('login', 'POST', credentials)
  assert.equal(account.role, 'admin')
  const admin = api(base, cookie)
  assert.deepEqual((await admin('admin/accounts')).data, [account])
  assert.deepEqual((await admin('admin/releases')).data, [])
  const upload = 'admin/releases?file=field.lwmod'
  const first = (await admin(upload, 'POST', await fixture())).data
  const edit = text => ({ document: { text }, summary: { name: text } })
  const { id } = (await admin('rosters', 'POST', {
    releaseDigest: first.digest, ...edit('Original'),
  }, 201)).data
  const path = 'rosters/' + id
  await admin(path, 'PUT', edit('Saved'), 200, 1)

  const resumed = api(await restart(), cookie)
  assert.deepEqual((await resumed('session')).data.account, account)
  const saved = (await resumed(path)).data
  assert.equal(saved.revision, 2)
  assert.deepEqual(saved.document, { text: 'Saved' })
  assert.equal(saved.release.digest, first.digest)
  const updated = (await resumed(upload, 'POST', await fixture('2.0.0'))).data
  assert.equal(updated.migration.done, true)
  assert.equal(updated.migration.completed, 1)
  assert.equal(updated.migration.failed, 0)

  const fresh = await recreate()
  const login = await api(fresh)('login', 'POST', credentials)
  assert.deepEqual(login.data, account)
  const reopened = api(fresh, login.cookie)
  const systems = (await reopened('systems')).data
  assert.deepEqual(systems.map(r => r.digest), [updated.digest, first.digest])
  for (const release of systems) {
    assert.ok(release.enabled && release.available)
    assert.match((await reopened(release.assetBase + release.manifest.rules)).data, /export function inspect/)
  }
  const migrated = (await reopened(path)).data
  assert.equal(migrated.revision, 3)
  assert.equal(migrated.release.digest, updated.digest)
  assert.equal(migrated.createdVersion, '1.0.0')
  assert.deepEqual(migrated.document, saved.document)
  assert.equal(migrated.summary.status, 'valid')
  return health.hostApi
}
