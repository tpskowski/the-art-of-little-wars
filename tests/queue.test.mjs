import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { canReviewDraft, SaveQueue } from '../client/src/queue.ts'
import { ApiError, refreshIndex } from '../client/src/api.ts'
import { amount, backup, costText, readBackup } from '../client/src/modules.ts'

const release = { id: 'test-field', digest: 'a'.repeat(64), version: '1.0.0', documentSchema: 1 }
const roster = { id: 'item', revision: 3, document: { text: 'initial' }, release }
const account = 'me'
const rules = {
  inspect(doc) {
    if (typeof doc.text !== 'string') throw Error('Unreadable')
    return { summary: { name: doc.text }, findings: [], status: 'valid' }
  },
}

function editor(overrides = {}) {
  const journal = []
  const sent = []
  const committed = []
  const queue = new SaveQueue({
    account, roster, rules, debounce: 60000, committed: receipt => committed.push(receipt),
    persist: async (key, data) => journal.push({ key, data }),
    send: async (id, revision, edit) => {
      sent.push({ id, revision, ...edit })
      return { id, revision: revision + 1 }
    },
    ...overrides,
  })
  return { queue, journal, sent, committed }
}

test('typing coalesces, undo and redo re-inspect, a malformed edit never replaces the last good state', async () => {
  const { queue, sent, committed, journal } = editor()
  queue.change({ text: 'one' })
  queue.change({ text: 'two' })
  queue.undo()
  assert.equal(queue.get().report.summary.name, 'one')
  queue.redo()
  assert.throws(() => queue.change({}), /Unreadable/)
  await queue.flush()
  await tick()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].summary.name, 'two')
  assert.equal(sent[0].revision, 3)
  assert.equal(committed[0].revision, 4)
  assert.equal(queue.get().status, 'saved')
  assert.equal(journal.at(-1).data, undefined)
  queue.undo()
  queue.change({ text: 'branch' })
  assert.equal(queue.get().canRedo, false)
  queue.close()
})

test('a newer local draft survives an older save and uses its acknowledged revision', async () => {
  const gate = Promise.withResolvers()
  const sent = []
  const { queue, journal } = editor({
    send: async (id, revision, data) => {
      sent.push({ revision, ...data })
      await gate.promise
      return { id, revision: revision + 1 }
    },
  })
  queue.change({ text: 'sent' })
  const first = queue.flush()
  queue.change({ text: 'newest' })
  void queue.flush()
  assert.equal(sent.length, 1)
  gate.resolve()
  await first
  await tick()
  assert.equal(queue.get().status, 'pending')
  assert.equal(journal.at(-1).data.revision, 4)
  assert.equal(journal.at(-1).data.document.text, 'newest')
  assert.ok(journal.every(row => row.data?.account === account))
  await queue.flush()
  assert.equal(sent[1].revision, 4)
  assert.equal(queue.get().revision, 5)
  assert.equal(queue.get().status, 'saved')
  queue.close()
})

test('failed saves retain the latest draft, retry independently, and do not auto-retry a conflict', async () => {
  let n = 0
  const one = editor({ send: async () => {
    n++
    if (n === 1) throw new ApiError(0, 'Offline')
    if (n === 2) return { revision: 4 }
    throw new ApiError(412, 'Stale')
  } })
  const two = editor()
  one.queue.change({ text: 'offline' })
  two.queue.change({ text: 'another tab' })
  await Promise.all([one.queue.flush(), two.queue.flush()])
  assert.equal(two.queue.get().status, 'saved')
  assert.equal(one.queue.get().status, 'failed')
  assert.notEqual(one.queue.key, two.queue.key)
  one.queue.change({ text: 'later' })
  await tick()
  assert.equal(one.journal.at(-1).data.document.text, 'later')
  one.queue.retry()
  await one.queue.flush()
  assert.equal(one.queue.get().status, 'saved')
  one.queue.change({ text: 'conflicting' })
  await one.queue.flush()
  assert.equal(one.queue.get().status, 'conflict')
  one.queue.retry()
  assert.equal(n, 3)
  await one.queue.discard()
  assert.equal(one.journal.at(-1).data, undefined)
  two.queue.close()
})

test('recovery needs confirmation, stale drafts remain local, storage failure is visible', async () => {
  const removed = []
  const doc = { text: 'from recovery' }
  for (const revision of [2, 3]) {
    const { queue, sent } = editor({ forget: async draft => removed.push(draft) })
    queue.change(doc, { revision, document: doc })
    await queue.flush()
    assert.equal(sent.length, 0)
    assert.equal(queue.get().status, revision === 3 ? 'recovered' : 'conflict')
    queue.retry()
    await queue.flush()
    assert.equal(sent.length, revision === 3 ? 1 : 0)
    queue.close()
  }
  await tick()
  assert.equal(removed.length, 2)
  const { queue } = editor({ persist: async () => { throw Error('Full') } })
  queue.change(doc)
  await tick()
  assert.equal(queue.get().storageFailed, true)
  queue.close()
})

test('a stale draft retains its base revision across edits and repeated recovery', async () => {
  const options = { forget: async () => {} }
  const first = editor(options)
  first.queue.change({ text: 'old' }, { revision: 2 })
  first.queue.change({ text: 'edited' })
  first.queue.undo()
  await tick()
  first.queue.close()
  assert.deepEqual(first.journal.map(entry => entry.data.revision), [2, 2, 2])
  const draft = first.journal.at(-1).data
  const second = editor(options)
  second.queue.change(draft.document, draft)
  assert.equal(second.queue.get().status, 'conflict')
  second.queue.retry()
  await second.queue.flush()
  assert.equal(second.sent.length, 0)
  second.queue.close()
})

test('reviewing another draft requires a free or saved queue', async () => {
  const { queue } = editor()
  assert.equal(canReviewDraft(), true)
  queue.change({ text: 'still editing' })
  assert.equal(canReviewDraft(queue), false)
  await queue.flush()
  assert.equal(canReviewDraft(queue), true)
  queue.change({ text: 'older draft' }, { revision: 2 })
  assert.equal(canReviewDraft(queue), false)
  queue.close()
})

test('a delayed copy clears only the snapshot that was copied', async () => {
  const { queue, journal } = editor({ forget: async () => {} })
  queue.change({ text: 'old' }, { revision: 2 })
  queue.change({ text: 'copy this' })
  const pending = queue.saveCopy(async edit => {
    assert.equal(edit.document.text, 'copy this')
    await tick()
    return { id: 'copy' }
  })
  queue.undo()
  assert.equal(await pending, undefined)
  assert.equal(journal.at(-1).data.document.text, 'old')
  queue.redo()
  assert.equal(queue.get().document.text, 'copy this')
  assert.deepEqual(await queue.saveCopy(async () => ({ id: 'second' })), { id: 'second' })
  assert.equal(journal.at(-1).data, undefined)
})

test('backup is data, only an exact enabled release can read it, cost handles halves and unknowns', () => {
  const value = backup(release, roster.document)
  const installed = { digest: release.digest, manifest: release, available: true, enabled: true }
  assert.equal(readBackup(value, [installed]).release, installed)
  assert.throws(() => readBackup({ ...value, rules: 'unexpected' }, [installed]))
  assert.throws(() => readBackup({ ...value, release: { ...release, ui: 'unexpected' } }, [installed]))
  assert.throws(() => readBackup(value, [{ ...installed, enabled: false }]))
  assert.throws(() => readBackup(value, [{ ...installed, digest: 'b'.repeat(64) }]))
  assert.equal(amount(303, 2), '151½')
  assert.equal(costText({ total: null, known: 1, scale: 2, target: 4, unit: 'pts' }), '½ + ? / 2 pts')
})

test('a slow library response cannot replace the latest save or hide a registry change', () => {
  const before = { id: 'one', revision: 4, updatedAt: 10, summary: { name: 'Old' } }
  const saved = { ...before, revision: 5, updatedAt: 30, summary: { name: 'Edited' } }
  const second = { id: 'two', revision: 1, updatedAt: 20 }
  const previous = { lists: [saved], releases: [release] }
  const result = refreshIndex(previous, { lists: [second, before], releases: [] })
  assert.deepEqual(result, { lists: [saved, second], releases: [] })
  const archived = { ...saved, archived: true, revision: 6, updatedAt: 40 }
  assert.equal(refreshIndex(result, { lists: [archived, second], releases: [] }).lists[0], archived)
})

test('a broken module report never reaches the editor, journal or save queue', () => {
  const { queue, sent, journal } = editor({
    rules: { inspect: doc => ({ ...rules.inspect(doc), ...doc.override }) },
  })
  for (const override of [
    { findings: [null] },
    { findings: [{ code: 'test', severity: 'info', message: { invalid: true } }] },
    { cost: { unit: 'pts', known: 1, total: 1, scale: 0 } },
    { summary: { name: 'Too long', description: 'é'.repeat(1025) } },
    { summary: { name: 'Invalid', count: -1 } },
  ]) assert.throws(() => queue.change({ text: 'bad', override }), /inspection result/)
  assert.deepEqual(queue.get().document, roster.document)
  assert.equal(queue.get().canUndo, false)
  assert.equal(journal.length, 0)
  assert.equal(sent.length, 0)
  queue.close()
})
