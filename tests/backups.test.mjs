import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { link, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { unzipSync, zipSync } from 'fflate'
import pkg from '../package.json' with { type: 'json' }
import { api, startServer } from './server.mjs'
import { fixture } from './fixture.mjs'
import { packDirectory } from '../sdk/pack.mjs'

const exe = resolve(process.env.CARGO_TARGET_DIR || 'target', 'debug',
  process.platform === 'win32' ? 'little-wars.exe' : 'little-wars')

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'alw-snapshot-'))
  const data = join(dir, 'source')
  const env = { ...process.env, LW_DATA_DIR: data }
  delete env.LW_BACKUP_KEY_FILE
  const run = (args, code = 0) => {
    const r = spawnSync(exe, ['backup', ...args, '--json'], { env, encoding: 'utf8', windowsHide: true, timeout: 30000 })
    assert.equal(r.status, code, args.join(' ') + '\n' + (r.error || r.stderr + r.stdout.slice(0, 600)))
    const result = JSON.parse(r.stdout)
    assert.equal(result.api, 1)
    assert.equal(result.ok, code === 0)
    assert.equal(result.code, code)
    return code ? result.error : result.data
  }
  const servers = []
  const start = async path => {
    const server = await startServer(path)
    servers.push(server)
    return server
  }
  t.after(async () => {
    for (const s of servers) await s.stop()
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  })
  const server = await start(data)
  const adminUser = { username: 'admin', password: randomUUID() }
  const cookie = (await api(server.base)('setup', 'POST', adminUser)).cookie
  const admin = api(server.base, cookie)
  return { dir, data, run, start, server, admin, adminUser }
}

test('online WAL, system recovery point, migration reports, users, sessions, replacement and rollback', async t => {
  const { dir, run, start, server, admin, adminUser } = await setup(t)
  const version = run(['capabilities'])
  assert.equal(version.version, pkg.version)
  const health = (await api(server.base)('health')).data
  assert.equal(health.build, version.build)
  assert.equal(spawnSync(exe, ['--version'], { encoding: 'utf8', windowsHide: true }).stdout.trim(),
    'little-wars ' + pkg.version + ' (' + health.build + ')')
  const user = { username: 'player@example.org', password: randomUUID() }
  await admin('admin/accounts', 'POST', { displayName: 'Player', email: user.username, password: user.password }, 201)
  const login = (base, who) => api(base)('login', 'POST', who)
  const { cookie } = await login(server.base, user)
  const player = api(server.base, cookie)
  for (const [request, code] of [[api(server.base), 401], [player, 403]]) {
    await request('admin/backups', 'GET', undefined, code)
    await request('admin/backups', 'POST', { action: 'create' }, code)
  }
  const upload = 'admin/releases?file=field.lwmod'
  const first = (await admin(upload, 'POST', await fixture())).data
  const edit = text => ({ document: { text }, summary: { name: text } })
  const { id } = (await player('rosters', 'POST', { releaseDigest: first.digest, ...edit('First') }, 201)).data
  const path = 'rosters/' + id
  await player(path, 'PUT', edit('Army'), 200, 1)
  const next = (await admin(upload, 'POST', await fixture('2.0.0'))).data
  const [before] = run(['list'])
  assert.equal(before.reason, 'system')
  assert.equal(before.alw.systems.length, 1)
  const history = (await player(path + '/history')).data
  assert.equal(history.length, 3)
  assert.ok(history[0].migration)
  const { token } = (await admin('admin/invitations', 'POST', { email: 'pending@example.org' }, 201)).data
  const point = run(['create', 'full', '--reason', 'upgrade', '--require-rehearsal'])
  assert.equal(point.alw.counts.migrationReports, 1)
  assert.equal(point.version, pkg.version)
  assert.equal(run(['restore', point.id]).preview, true)
  run(['restore', point.id, '--replace'], 2)
  run(['restore', point.id, '--replace', '--confirm'], 3)
  const target = join(dir, 'recovered')
  run(['restore', point.id, '--to', target])
  run(['restore', point.id, '--to', target], 1)
  const restored = await start(target)
  await api(restored.base)('invitations/preview', 'POST', { token }, 410)
  await api(server.base)('invitations/preview', 'POST', { token })
  await api(restored.base, cookie)('rosters', 'GET', undefined, 401)
  const reopened = api(restored.base, (await login(restored.base, user)).cookie)
  const roster = (await reopened(path)).data
  assert.equal(roster.release.digest, next.digest)
  assert.deepEqual(roster.document, { text: 'Army' })
  assert.deepEqual((await reopened(path + '/history')).data, history)
  assert.deepEqual((await reopened('systems')).data, (await player('systems')).data)
  await login(restored.base, adminUser)
  await restored.stop()
  const manage = (action, fields = {}, status = 200) => admin('admin/backups', 'POST', { action, ...fields }, status)
  const ui = (await manage('create')).data
  assert.equal((await manage('inspect', { id: ui.id })).data.id, ui.id)
  assert.equal((await manage('verify', { id: ui.id })).data.rehearsed, true)
  await manage('recover', { id: ui.id, confirm: 'wrong' }, 409)
  assert.ok((await manage('recover', { id: ui.id, confirm: ui.id })).data.recovery)
  assert.equal((await admin('admin/backups')).data.entries.length, 3)
  await server.stop()
  const result = run(['restore', before.id, '--replace', '--confirm'])
  assert.ok(result.rollbackId)
  const count = () => run(['create', 'full']).alw.counts.revisions
  assert.equal(count(), 2)
  const repo = join(dir, 'offline')
  const policy = join(dir, 'offline.json')
  await writeFile(policy, JSON.stringify({ destination: repo }))
  run(['configure', policy])
  await rename(repo, repo + '-unmounted')
  await writeFile(repo, 'storage unavailable')
  run(['list'], 1)
  run(['rollback', result.rollbackId, '--replace', '--confirm'])
  await writeFile(policy, '{}')
  run(['configure', policy])
  assert.equal(count(), 3)
})

test('an identical repair must satisfy backup policy before migrating imported armies', async t => {
  const { admin, dir, run } = await setup(t)
  const upload = 'admin/releases?file=field.lwmod'
  const old = (await admin(upload, 'POST', await fixture())).data
  const upgrade = await fixture('2.0.0')
  await admin(upload, 'POST', upgrade)
  const { data: army } = await admin('rosters', 'POST', { source: 'backup', releaseDigest: old.digest,
    document: { text: 'Late import' }, summary: { name: 'Late import' } }, 201)
  const policy = join(dir, 'policy.json')
  await writeFile(policy, JSON.stringify({ requireEncryption: true }))
  run(['configure', policy])
  await admin(upload, 'POST', upgrade, 409)
  assert.equal((await admin('rosters/' + army.id)).data.revision, 1)
  assert.equal(run(['list']).length, 1)
  await writeFile(policy, '{}')
  run(['configure', policy])
  assert.equal((await admin(upload, 'POST', upgrade)).data.migration.completed, 1)
  const [latest, first] = run(['list'])
  assert.notEqual(latest.id, first.id)
  assert.equal(latest.reason, 'system')
  assert.equal(latest.alw.counts.revisions, 1)
  await admin(upload, 'POST', upgrade)
  assert.equal(run(['list']).length, 2, 'file-only repair needs no new point')
})

test('a local file cannot satisfy mirror policy through an alias, a hard link or old settings', async t => {
  const { data, dir, run } = await setup(t)
  const repo = join(dir, 'local')
  const mirror = join(dir, 'mirror')
  const config = join(dir, 'config.json')
  const settings = { destination: repo, mirror: repo, requireMirror: true, keep: 1 }
  for (const path of [repo, join(repo, 'nested'), data, dir]) {
    await writeFile(config, JSON.stringify({ ...settings, mirror: path }))
    run(['configure', config], 1)
  }
  await mkdir(mirror)
  await writeFile(config, JSON.stringify({ ...settings, mirror }))
  run(['configure', config])
  const point = run(['create', 'full'])
  assert.ok(run(['status']).healthy)
  await rm(join(mirror, point.file))
  await link(join(repo, point.file), join(mirror, point.file))
  assert.equal(run(['status']).healthy, false)
  assert.equal(run(['verify', point.id]).mirrored, false)
  run(['mirror', point.id], 1)
  await writeFile(join(data, '.alw-control', 'settings.json'), JSON.stringify(settings))
  run(['create', 'full'], 1)
  assert.equal(run(['verify', point.id]).mirrored, false)
  assert.equal(run(['status']).healthy, false)
  run(['prune', '--apply'], 1)
  assert.equal(run(['list']).length, 2)
})

test('previous verification records cannot qualify for health or block current retention', async t => {
  const { data, dir, run } = await setup(t)
  const config = join(dir, 'settings.json')
  await writeFile(config, JSON.stringify({ keep: 1 }))
  run(['configure', config])
  const old = run(['create', 'full'])
  const path = join(data, '.alw-control', 'records', old.id + '.json')
  const record = JSON.parse(await readFile(path))
  delete record.verifiedSchema
  await writeFile(path, JSON.stringify(record))
  assert.equal(run(['status']).healthy, false)
  const first = run(['create', 'full'])
  const latest = run(['create', 'full'])
  assert.equal(run(['status']).healthy, true)
  assert.deepEqual(run(['prune', '--apply']).candidates, [first.id])
  assert.deepEqual(run(['list']).map(p => p.id), [latest.id, old.id])
})

test('health measures snapshot age even after a fresh verification', async t => {
  const { dir, run } = await setup(t)
  const policy = join(dir, 'settings.json')
  await writeFile(policy, JSON.stringify({ maxAgeSeconds: 1 }))
  run(['configure', policy])
  const point = run(['create', 'full'])
  await delay(1100)
  run(['verify', point.id])
  const status = run(['status'])
  assert.ok(status.stale && !status.healthy && status.ageSeconds >= 1)
  assert.ok(run(['status', '--max-age-seconds', '3600']).healthy)
  run(['status', '--max-age-seconds', '0'], 2)
})

test('an interrupted first restore stays blocked across repeated starts until a verified retry', async t => {
  const { dir, start, run, adminUser } = await setup(t)
  const point = run(['create', 'full'])
  const target = join(dir, 'interrupted')
  const control = join(target, '.alw-control')
  const id = randomUUID()
  await mkdir(join(control, 'rollback', id), { recursive: true })
  await writeFile(join(control, 'switch.json'), JSON.stringify({ id, originals: [] }))
  await writeFile(join(target, 'library.sqlite'), 'incomplete')
  await assert.rejects(start(target), /stopped before listening/)
  assert.equal(run(['recover-switch', '--data-dir', target]).recovered, false)
  await assert.rejects(start(target), /stopped before listening/)
  assert.equal(run(['status', '--data-dir', target]).recoveryIncomplete, true)
  assert.equal((await readdir(target)).includes('library.sqlite'), false)
  run(['restore', point.id, '--to', target])
  assert.equal(run(['status', '--data-dir', target]).switchPending, false)
  const restored = await start(target)
  await api(restored.base)('login', 'POST', adminUser)
})

test('strict encryption, independent mirror, safe retention and failure reporting', async t => {
  const { dir, run, data } = await setup(t)
  const key = join(dir, 'private.alwkey')
  const wrong = join(dir, 'other.alwkey')
  const mirror = join(dir, 'mounted')
  const config = join(dir, 'settings.json')
  for (const file of [key, wrong]) run(['keygen', file])
  run(['keygen', key], 1)
  run(['keygen', join(data, 'bad.alwkey')], 1)
  await writeFile(config, JSON.stringify({ keep: 1, requireEncryption: true, mirror, requireMirror: true }))
  run(['configure', config])
  assert.equal(run(['settings']).keep, 1)
  const create = ['create', 'full', '--reason', 'upgrade', '--require-encryption', '--require-mirror', '--require-rehearsal']
  run(create, 1)
  assert.equal(run(['list']).length, 0)
  const keyed = [...create, '--key-file', key]
  assert.match(run(keyed, 1), /retained/)
  const [point] = run(['list'])
  assert.ok(point.encrypted && point.verified && !point.mirrored)
  assert.equal(run(['status']).last.state, 'failed')
  assert.equal(run(['status']).last.detail.retainedId, point.id)
  run(['verify', point.id, '--key-file', wrong], 1)
  await mkdir(mirror)
  run(['mirror', point.id, '--key-file', key])
  const file = join(mirror, point.file)
  assert.ok(run(['verify', file, '--key-file', key]).rehearsed)
  run(['restore', file, '--key-file', key, '--to', join(dir, 'copy')])
  const newer = run(keyed)
  const prune = ['prune', '--key-file', key]
  assert.deepEqual(run(prune).candidates, [point.id])
  assert.equal(run(['list']).length, 2)
  run(['prune', '--key-file', wrong, '--apply'], 1)
  assert.equal(run(['list']).length, 2)
  run([...prune, '--apply'])
  assert.equal(run(['list'])[0].id, newer.id)
  const bytes = await readFile(file)
  bytes[bytes.length - 1] ^= 1
  await writeFile(file, bytes)
  run(['verify', file, '--key-file', key], 1)
})

test('reject unsafe, incompatible, incomplete or modified archives and recover interrupted switches', async t => {
  const { data, dir, run, server } = await setup(t)
  const destination = join(dir, 'backups')
  const snapshot = run(['create', 'full', '--destination', destination])
  const zip = unzipSync(await readFile(join(destination, snapshot.file)))
  const bad = join(dir, 'invalid.alwbackup.zip')
  for (const patch of [{ app: 'the-devils-toys' }, { version: '100.0.0' }, { format: 2 }, { dependencies: ['missing'] },
    { files: [{ path: '../escape', from: 'archive', hash: '0'.repeat(64), size: 0 }] }]) {
    const manifest = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(zip['manifest.json'])), ...patch }))
    const digest = Buffer.from(createHash('sha256').update(manifest).digest('hex'))
    await writeFile(bad, zipSync({ ...zip, 'manifest.json': manifest, 'manifest.sha256': digest }))
    run(['verify', bad], 1)
  }
  zip['library.sqlite'][40] ^= 1
  await writeFile(bad, zipSync(zip))
  await server.stop()
  run(['restore', bad, '--replace', '--confirm'], 1)
  const control = join(data, '.alw-control')
  const id = randomUUID()
  const old = join(control, 'rollback', id)
  await mkdir(old, { recursive: true })
  const names = ['library.sqlite', 'modules', ...(await readdir(data)).filter(f => f.startsWith('library.sqlite-'))]
  await writeFile(join(control, 'switch.json'), JSON.stringify({ id, originals: names }))
  await rename(join(data, names[0]), join(old, names[0]))
  await writeFile(join(data, names[0]), 'unfinished')
  assert.equal(run(['status']).switchPending, true)
  run(['create', 'full'], 1)
  assert.ok(run(['recover-switch']).recovered)
  assert.equal(run(['recover-switch']).recovered, false)
  assert.equal(run(['create', 'full']).alw.counts.accounts, 1)
})

test('recover a real Little Wars army and artwork, refuse a missing module and clear interrupted staging', async t => {
  const { admin, server, adminUser, dir, data, run, start } = await setup(t)
  const { data: game } = await admin('admin/releases', 'POST', await packDirectory('modules/little-wars'))
  const document = JSON.parse(await readFile('tests/fixtures/little-wars/balanced.json'))
  const { data: army } = await admin('rosters', 'POST', {
    releaseDigest: game.digest, document, summary: { name: 'Original army' },
  }, 201)
  const copy = join(dir, 'Windows export.alwbackup.zip')
  const point = run(['create', 'full', '--export', copy])
  const abandoned = join(data, 'alw-backups', '.alw-' + point.instance + '-interrupted.partial')
  await writeFile(abandoned, 'incomplete')
  const control = join(data, '.alw-control')
  await mkdir(join(control, 'work', 'stage-interrupted'))
  await writeFile(join(control, 'last.json'), JSON.stringify({ state: 'pending', command: 'create' }))
  assert.equal(run(['status']).healthy, false)
  run(['create', 'full'])
  await assert.rejects(readFile(abandoned), { code: 'ENOENT' })
  assert.deepEqual(await readdir(join(control, 'work')), [])
  const target = join(dir, 'campaign')
  run(['restore', copy, '--to', target])
  const restored = await start(target)
  const call = api(restored.base, (await api(restored.base)('login', 'POST', adminUser)).cookie)
  assert.deepEqual((await call('rosters/' + army.id)).data.document, document)
  assert.equal((await call('systems')).data[0].digest, game.digest)
  const asset = 'assets/' + game.digest + '/assets/library/card.jpg'
  assert.equal((await call(asset)).headers.get('content-type'), 'image/jpeg')
  await server.stop()
  await rm(join(data, 'modules', game.digest, game.manifest.rules))
  assert.match(run(['create', 'full'], 1), /Missing or invalid module/)
  assert.equal(run(['list']).length, 2)
})

test('a required point gates game updates and preserves archived data through migration 7', async t => {
  const { DatabaseSync } = await import('node:sqlite')
  const { admin, dir, data, server, run, start, adminUser } = await setup(t)
  const release = await fixture('1.0.0')
  const manifest = JSON.parse(Buffer.from(unzipSync(release)['manifest.json']))
  const numbered = version => fixture(version, {
    'manifest.json': JSON.stringify({ ...manifest, version, epoch: 2 }),
  })
  const game = (await admin('admin/releases', 'POST', await numbered('1.0.0'))).data
  const army = (await admin('rosters', 'POST', {
    releaseDigest: game.digest, document: { text: 'Reserve' }, summary: { name: 'Reserve' },
  }, 201)).data
  const policy = join(dir, 'policy.json')
  await writeFile(policy, JSON.stringify({ requireEncryption: true }))
  run(['configure', policy])
  await admin('admin/releases', 'POST', await numbered('2.0.0'), 409)
  assert.equal((await admin('systems')).data.length, 1)
  await writeFile(policy, '{}')
  run(['configure', policy])
  await server.stop()
  // Recreate the pre-0007 state in this synthetic library only.
  const db = new DatabaseSync(join(data, 'library.sqlite'))
  try {
    db.exec('UPDATE rosters SET archived=1; DELETE FROM _sqlx_migrations WHERE version=7')
  } finally { db.close() }
  run(['create', 'full'], 1)
  const upgraded = await start(data)
  const point = run(['create', 'full'])
  assert.equal(point.alw.systems[0].epoch, 2)
  assert.equal(point.alw.systems[0].digest, game.digest)
  const target = join(dir, 'after-migration')
  run(['restore', point.id, '--to', target])
  await upgraded.stop()
  const restored = await start(target)
  const call = api(restored.base, (await api(restored.base)('login', 'POST', adminUser)).cookie)
  assert.deepEqual((await call('rosters/' + army.id)).data.document, { text: 'Reserve' })
  assert.equal((await call('rosters/' + army.id + '/history')).data.length, 1)
  assert.equal((await call('systems')).data[0].manifest.epoch, 2)
})
