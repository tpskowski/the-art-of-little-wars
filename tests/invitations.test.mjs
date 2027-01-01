import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { api, startServer } from './server.mjs'

test('a single invitation creates a player with the invited email and signs them in', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'alw-invite-'))
  const server = await startServer(dir)
  t.after(async () => {
    await server.stop()
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  const guest = api(server.base)
  const { cookie } = await guest('setup', 'POST', { displayName: 'Admin', password: randomUUID() })
  const admin = api(server.base, cookie)
  const email = 'Pat@example.org'
  const invites = 'admin/invitations'
  const preview = 'invitations/preview'
  const accept = 'invitations/accept'
  const issue = async address => (await admin(invites, 'POST', { email: address }, 201)).data
  await guest(invites, 'POST', { email }, 401)
  await admin(invites, 'POST', { email: 'invalid' }, 422)
  const first = await issue(email)
  assert.equal((await admin('admin/accounts')).data.length, 1)
  assert.deepEqual((await admin(invites)).data, [first.invitation])
  assert.ok(first.invitation.expiresAt > Date.now())
  await admin(invites, 'POST', { email: email.toLowerCase() }, 409)
  await guest(preview, 'POST', { token: first.token })
  const replaceId = first.invitation.id
  await admin(invites, 'POST', { email: 'other@example.org', replaceId }, 409)
  const second = (await admin(invites, 'POST', { email: email.toLowerCase(), replaceId }, 201)).data
  await admin(invites, 'POST', { email, replaceId }, 409)
  await admin(invites + '/' + replaceId, 'DELETE', undefined, 409)
  await guest(preview, 'POST', { token: second.token })
  await guest(preview, 'POST', { token: first.token }, 410)
  await admin(invites + '/' + second.invitation.id, 'DELETE', undefined, 204)
  await guest(preview, 'POST', { token: second.token }, 410)
  const expired = await issue(email)
  const db = new DatabaseSync(join(dir, 'library.sqlite'))
  try {
    db.prepare('UPDATE player_invitations SET expires_at=unixepoch() WHERE id=?').run(expired.invitation.id)
  } finally { db.close() }
  assert.deepEqual((await admin(invites)).data, [])
  await guest(preview, 'POST', { token: expired.token }, 410)
  await guest(accept, 'POST', { token: expired.token, displayName: 'Pat', password: randomUUID() }, 410)
  await admin(invites + '/' + expired.invitation.id, 'DELETE', undefined, 409)
  await admin(invites, 'POST', { email, replaceId: expired.invitation.id }, 409)
  const { token } = await issue(email)
  assert.deepEqual((await guest(preview, 'POST', { token })).data, { email })
  const input = { token, displayName: 'Pat Lee', password: randomUUID() }
  await guest(accept, 'POST', { ...input, password: 'short' }, 422)
  await guest(accept, 'POST', { ...input, email: 'another@example.org' }, 422)
  await admin(accept, 'POST', input, 409)
  const library = new DatabaseSync(join(dir, 'library.sqlite'))
  try {
    library.exec("CREATE TRIGGER fail_session BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'test'); END")
    await guest(accept, 'POST', input, 500)
    library.exec('DROP TRIGGER fail_session')
  } finally { library.close() }
  assert.equal((await admin('admin/accounts')).data.length, 1)
  await guest(preview, 'POST', { token })
  const submit = () => fetch(server.base + 'api/v1/' + accept, {
    method: 'POST', headers: { 'X-Little-Wars': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  const responses = await Promise.all([submit(), submit()])
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 410])
  const success = responses.find(r => r.ok)
  const result = { data: await success.json(), cookie: success.headers.get('set-cookie').split(';')[0] }
  assert.equal(result.data.role, 'player')
  assert.equal(result.data.email, email)
  assert.equal(result.data.displayName, input.displayName)
  const player = api(server.base, result.cookie)
  assert.deepEqual((await player('session')).data.account, result.data)
  await player(invites, 'GET', undefined, 403)
  assert.deepEqual((await admin(invites)).data, [])
  await guest(accept, 'POST', input, 410)
  await admin(invites, 'POST', { email: email.toUpperCase() }, 409)
  const login = await guest('login', 'POST', { username: email.toLowerCase(), password: input.password })
  assert.deepEqual(login.data, result.data)
})
