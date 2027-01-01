import assert from 'node:assert/strict'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { unzipSync } from 'fflate'
import { copySource, describeChanges, openList, presentUpdates, recoverDocument, startEditor } from '../client/src/migration.ts'
import { migrate } from '../sdk/inspect.ts'
import { fixture } from './fixture.mjs'
import { api, startServer } from './server.mjs'

const unchanged = { status: 'valid', summary: { name: 'North' }, findings: [] }
const edit = text => ({ document: { text }, summary: { name: text, status: 'valid' } })

test('compare rule effects independently of profile changes and ignore cosmetic text', () => {
  const cost = total => ({ unit: 'pts', scale: 2, total, known: total })
  const problem = { code: 'limit', targets: ['one'], severity: 'error', message: 'Over limit' }
  const before = { ...unchanged, cost: cost(10) }
  const after = { ...unchanged, cost: cost(11), findings: [problem], status: 'invalid' }
  assert.deepEqual(describeChanges(before, after, []), ['5 pts → 5½ pts', 'Valid → Invalid', 'Over limit'])
  assert.deepEqual(describeChanges(after, before, []), ['5½ pts → 5 pts', 'Invalid → Valid', 'Resolved — Over limit'])
  assert.deepEqual(describeChanges(before, before, ['Profile changed']), ['Profile changed'])
  assert.deepEqual(describeChanges(after, { ...after, findings: [{ ...problem, message: 'Too large' }] }, []), [])
  const repeated = { ...after, findings: [problem, problem] }
  assert.deepEqual(describeChanges(repeated, repeated, []), [])
  assert.deepEqual(describeChanges(unchanged, { ...unchanged, status: 'needs-review' }, []), ['Valid → Needs review'])
  const many = describeChanges(before, before, Array.from({ length: 80 }, (_, i) => i + '😀'.repeat(900)))
  assert.equal(many.length, 50)
  assert.ok(many.every(line => Buffer.byteLength(line) <= 2048))
  const tiny = n => ({ ...unchanged, cost: { ...cost(n), scale: 10000000 } })
  assert.deepEqual(describeChanges(tiny(1), tiny(2), []), ['The calculated cost changed.'])
})

test('bad migrations cannot mutate their inputs or pass unchecked reports to storage', async () => {
  const source = { text: 'original' }
  const catalog = { name: 'v1' }
  const run = (result, report = unchanged) => migrate({
    migrate(from, doc, old) { doc.text = 'gone'; old.name = 'changed'; return result },
    inspect() { return report },
  }, {}, source, catalog)
  for (const changes of [false, [3], [' '], undefined]) assert.throws(() => run({ document: {}, changes }))
  for (const document of [null, [], { bad: NaN }, { bad: undefined }, new Map()]) {
    assert.throws(() => run({ document, changes: [] }))
  }
  assert.throws(() => run({ document: {}, changes: [] }, { status: 'valid' }))
  let called = false
  const custom = { id: 'A', toJSON() { called = true; return {} } }
  const getter = { get value() { called = true; return 42 } }
  for (const selection of [custom, getter, new Date(), Array(2), Object.assign([], { note: 'keep' }),
    { [Symbol('key')]: 1 }, Object.defineProperty({}, 'id', { value: 'hidden' })]) {
    assert.throws(() => run({ document: { selection }, changes: [] }), /unsupported/)
  }
  assert.equal(called, false)
  const nested = { selections: [{ id: 'A', enabled: true, value: null, count: 2 }] }
  assert.deepEqual(run({ document: nested, changes: [] }).document, nested)
  assert.equal(source.text, 'original')
  assert.equal(catalog.name, 'v1')
  await assert.rejects(() => fixture('2.0.0', {
    'rules.mjs': 'export function create() {} export function inspect() {}',
  }), /Missing migrate export/)
})

test('an install migrates all owners, keeps failures, and delivers private notices once', async t => {
  const data = await mkdtemp(join(tmpdir(), 'alw-migrate-'))
  const server = await startServer(data)
  t.after(async () => { await server.stop(); await rm(data, { recursive: true, force: true, maxRetries: 3 }) })
  const credentials = username => ({ username, password: 'test account password' })
  const session = await api(server.base)('setup', 'POST', credentials('manager'))
  const admin = api(server.base, session.cookie)
  await admin('admin/accounts', 'POST', { ...credentials('player'), email: 'player@example.org' }, 201)
  const user = await api(server.base)('login', 'POST', credentials('player@example.org'))
  const player = api(server.base, user.cookie)
  const install = async bytes => (await admin('admin/releases', 'POST', bytes)).data
  const first = await install(await fixture())
  const create = async (call, text) => (await call('rosters', 'POST', {
    releaseDigest: first.digest, ...edit(text),
  }, 201)).data.id
  const a = await create(player, 'affected')
  const b = await create(admin, 'silent')
  const c = await create(player, 'broken')
  const route = 'rosters/' + a
  const http = {
    open: async id => (await player('rosters/' + id)).data,
    systems: async () => (await player('systems')).data,
    notices: async id => (await player('rosters/' + id + '/updates')).data,
    seen: async (id, revision) => player('rosters/' + id + '/updates', 'POST', { revision }, 204),
  }
  const original = await http.open(a)
  await player(route, 'PUT', edit('affected'), 200, 1)
  const base = JSON.parse(Buffer.from(unzipSync(await fixture('2.0.0'))['manifest.json']))
  const candidate = async (version, fail) => fixture(version, {
    'manifest.json': JSON.stringify({ ...base, version, history: [
      { version, notes: 'Changed unit.' }, { version: '1.0.0', notes: 'Initial version.' },
    ] }),
    'rules.mjs': `
      export function create() { return { text: 'empty' } }
      export function inspect(doc) {
        return { status: doc.text === 'affected' ? 'invalid' : 'valid', summary: { name: doc.text }, findings: [] }
      }
      export function migrate(from, doc, catalog) {
        if (typeof fetch !== 'undefined' || typeof process !== 'undefined' || !catalog || globalThis.reused)
          throw Error('isolation failure')
        globalThis.reused = true
        if (doc.text === 'broken' && ${fail}) return { document: { bad: NaN }, changes: [] }
        return { document: doc, changes: doc.text === 'affected' ? ['Profile changed.'] : [] }
      }`,
  })
  const bytes = await candidate('3.0.0', true)
  const preview = (await admin('admin/releases/check', 'POST', bytes)).data
  assert.equal(preview.listCount, 3)
  assert.equal(preview.archivedCount, 0)
  assert.deepEqual(await http.open(c), (await openList(http, c, base.id)).roster)
  const progress = 'admin/releases/' + preview.digest + '/progress'
  await player(progress, 'GET', undefined, 403)
  const third = await install(bytes)
  assert.equal(third.migration.completed, 3)
  assert.equal(third.migration.failed, 1)
  assert.deepEqual((await admin(progress)).data, third.migration)
  assert.equal((await admin('rosters/' + b)).data.revision, 2)
  assert.deepEqual((await admin('rosters/' + b + '/updates')).data, [])
  const updated = await http.open(a)
  assert.equal(updated.archived, false)
  assert.equal(updated.summary.status, 'invalid')
  assert.equal(updated.createdVersion, '1.0.0')
  assert.equal(updated.revision, 3)
  assert.deepEqual(updated.document, original.document)
  assert.equal((await http.open(c)).release.digest, first.digest)
  assert.equal((await openList(http, c, base.id)).roster.revision, 1)
  await assert.rejects(() => openList(http, a, 'other'), /different game/)
  await admin(route, 'GET', undefined, 404)
  await admin(route + '/updates', 'GET', undefined, 404)
  await admin(route + '/updates', 'POST', { revision: 3 }, 404)
  await player(route, 'PUT', edit('stale'), 412, 2)
  await player(route, 'PUT', edit('affected'), 200, 3)
  await player(route + '/restore', 'POST', { revision: 1 }, 409, 4)
  assert.equal((await copySource(http, original)).release.digest, third.digest)
  assert.equal((await http.notices(a)).length, 1)
  await presentUpdates(http, a, 4, async () => false)
  assert.equal((await http.notices(a)).length, 1)
  const fourth = await install(await candidate('4.0.0', false))
  assert.equal(fourth.migration.failed, 0)
  assert.deepEqual((await http.systems()).map(r => r.digest), [fourth.digest, third.digest, first.digest])
  assert.equal((await http.open(a)).createdVersion, '1.0.0')
  assert.equal((await http.open(c)).release.digest, fourth.digest)
  assert.deepEqual((await player('systems/test-field/history')).data.map(r => r.version), ['4.0.0', '3.0.0', '1.0.0'])
  assert.equal((await player('systems/test-field/history')).data[2].notes, 'Initial version.')
  await player('assets/' + first.digest + '/rules.mjs')
  await access(join(data, 'modules', first.digest))
  await admin('admin/releases', 'POST', await fixture('1.0.0', { 'catalog.json': '{"changed":true}' }), 409)
  let shown = 0
  await presentUpdates(http, a, 5, async items => {
    shown++
    assert.deepEqual(items.map(n => n.report.to), ['3.0.0', '4.0.0'])
    return true
  })
  await presentUpdates(http, a, 5, async () => assert.fail('Notice repeated'))
  assert.equal(shown, 1)
  assert.equal((await http.open(a)).revision, 5)
  assert.equal((await install(await candidate('4.0.0', false))).migration.total, 0)

  // No saved list uses v1, but an offline editor may still have an unsaved draft.
  const draft = { ...original, document: { text: 'offline edits' } }
  const recovered = await recoverDocument(http, draft, {
    release: fourth,
    rules: {
      migrate: (from, doc, catalog) => {
        assert.equal(from.digest, first.digest)
        assert.deepEqual(catalog, {})
        return { document: doc, changes: [] }
      },
      inspect: () => unchanged,
    },
  }, async source => ({ catalog: (await player(source.assetBase + source.manifest.catalog)).data }))
  assert.deepEqual(recovered, draft.document)
  const copy = await player('rosters', 'POST', {
    source: 'copy', releaseDigest: first.digest, ...edit('offline edits'),
  }, 201)
  assert.deepEqual((await http.open(copy.data.id)).document, draft.document)
})

test('editor load errors and closed tabs leave reports pending', async () => {
  const open = (ui, css = Promise.resolve()) => startEditor(Promise.resolve(ui), css, {}, {}, () => true)
  await assert.rejects(open({}), /Missing editor/)
  await assert.rejects(open({ mount() { throw Error('Bad selection') } }), /Bad selection/)
  await assert.rejects(open({ mount() { return {} } }), /Incomplete editor/)
  await assert.rejects(open({}, Promise.reject(Error('Missing stylesheet'))), /Missing stylesheet/)
  const items = [{ revision: 3 }, { revision: 4 }]
  const seen = []
  const http = { notices: async () => items, seen: async (_, revision) => seen.push(revision) }
  await presentUpdates(http, 'item', 3, async () => false)
  assert.deepEqual(seen, [])
  await presentUpdates(http, 'item', 3, async () => true)
  assert.deepEqual(seen, [3])
})

test('a numbering reset upgrades old lists and outranks reinstalled legacy packages', async t => {
  const data = await mkdtemp(join(tmpdir(), 'alw-reset-'))
  const server = await startServer(data)
  t.after(async () => { await server.stop(); await rm(data, { recursive: true, force: true, maxRetries: 3 }) })
  const session = await api(server.base)('setup', 'POST', { username: 'manager', password: 'test account password' })
  const call = api(server.base, session.cookie)
  const old = await fixture('2.0.0')
  const base = JSON.parse(Buffer.from(unzipSync(old)['manifest.json']))
  const first = (await call('admin/releases', 'POST', old)).data
  const list = (await call('rosters', 'POST', { releaseDigest: first.digest, ...edit('Fleet') }, 201)).data
  const version = '0.1.5'
  const manifest = { ...base, epoch: 1, version, history: [
    { epoch: 1, version, notes: 'Reset' }, { version: base.version, notes: 'Earlier' },
  ] }
  const next = await fixture(version, { 'manifest.json': JSON.stringify(manifest) })
  const query = '?update=' + first.digest
  const preview = (await call('admin/releases/check' + query, 'POST', next)).data
  assert.equal(preview.newer, true)
  assert.equal(preview.listCount, 1)
  const current = (await call('admin/releases' + query, 'POST', next)).data
  assert.equal(current.migration.completed, 1)
  assert.equal((await call('rosters/' + list.id)).data.release.digest, current.digest)
  await call('admin/releases', 'POST', old)
  assert.equal((await call('systems')).data[0].digest, current.digest)
  assert.equal((await call('systems/' + base.id + '/history')).data[0].version, version)
  await call('admin/releases?update=' + current.digest, 'POST', old, 409)

  const endpoint = 'admin/releases/' + current.digest
  await call(endpoint, 'PUT', { action: 'disable' })
  const pending = (await call('rosters', 'POST', { releaseDigest: first.digest, ...edit('Reserve') }, 201)).data
  const check = async () => (await call('admin/releases/check?update=' + current.digest, 'POST', next)).data
  const disabled = await check()
  assert.equal(disabled.enabled, false)
  assert.equal(disabled.automatic, false)
  assert.equal(disabled.listCount, 0)
  const repair = (await call('admin/releases', 'POST', next)).data
  assert.equal(repair.enabled, false)
  assert.equal(repair.migration, undefined)
  assert.equal((await call('rosters/' + pending.id)).data.release.digest, first.digest)
  await call(endpoint, 'PUT', { action: 'enable' })
  assert.equal((await check()).listCount, 1)
  assert.equal((await call('admin/releases', 'POST', next)).data.migration.completed, 1)
})

test('pooled workers isolate repeated imports, catalog mutations and failed jobs', async t => {
  const data = await mkdtemp(join(tmpdir(), 'alw-pool-'))
  const server = await startServer(data)
  t.after(async () => { await server.stop(); await rm(data, { recursive: true, force: true, maxRetries: 3 }) })
  const session = await api(server.base)('setup', 'POST', { username: 'manager', password: 'test account password' })
  const admin = api(server.base, session.cookie)
  const install = async bytes => (await admin('admin/releases', 'POST', bytes)).data
  const first = await install(await fixture())
  const ids = []
  for (let i = 0; i < 12; i++) {
    const text = 'note ' + i
    ids.push((await admin('rosters', 'POST', {
      releaseDigest: first.digest, document: { text }, summary: { name: text },
    }, 201)).data.id)
  }
  const next = await fixture('2.0.0', {
    'ui/shared.mjs': 'let calls = 0; export function count() { return ++calls }',
    'rules.mjs': `
      import { count } from './ui/shared.mjs'
      export function create() { return { text: 'new note' } }
      export function configure(catalog) {
        if (catalog.changed) throw Error('catalog reused')
        catalog.changed = true
      }
      export function migrate(from, doc, previous) {
        if (count() !== 1 || previous.changed || globalThis.last) throw Error('state leaked')
        globalThis.last = doc.text
        previous.changed = true
        if (doc.text === 'note 3') throw Error('single list failure')
        return { document: doc, changes: [] }
      }
      export function inspect(doc) {
        return { status: 'valid', findings: [], summary: { name: doc.text } }
      }`,
  })
  const preview = (await admin('admin/releases/check', 'POST', next)).data
  const result = (await admin('admin/releases?expected=' + preview.digest, 'POST', next)).data
  assert.equal(result.migration.completed, 12)
  assert.equal(result.migration.failed, 1)
  for (const [i, id] of ids.entries()) {
    const item = (await admin('rosters/' + id)).data
    assert.equal(item.revision, i === 3 ? 1 : 2)
    assert.equal(item.document.text, 'note ' + i)
  }
})
