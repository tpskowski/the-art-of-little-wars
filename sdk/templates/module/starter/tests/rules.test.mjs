import assert from 'node:assert/strict'
import test from 'node:test'
import { create, inspect, migrate } from '../src/rules.mjs'

test('updates preserve selections and reject unknown document formats', () => {
  const from = { id: '{{id}}', documentSchema: 1, version: '0.0.1', digest: 'a'.repeat(64) }
  const original = { name: 'Guard' }
  const result = migrate(from, original)
  assert.deepEqual(result, { document: original, changes: [] })
  assert.notEqual(result.document, original)
  assert.equal(inspect(result.document).status, 'valid')
  assert.throws(() => migrate({ ...from, documentSchema: 99 }, original))
})

test('a blank draft can become a named force', () => {
  const draft = create({})
  assert.equal(inspect(draft).status, 'incomplete')
  assert.equal(inspect({ ...draft, name: ' Guard ' }).summary.name, 'Guard')
  assert.equal(inspect({ name: 'Guard' }).status, 'valid')
  assert.throws(() => inspect({ name: 5 }))
})
