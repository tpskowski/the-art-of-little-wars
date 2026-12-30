import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { configure, countLimit, create, inspect, migrate, points, timeFor } from './rules.mjs'

const json = async path => JSON.parse(await readFile(new URL(path, import.meta.url)))
const catalog = await json('catalog.json')
configure(catalog)
const samples = await Promise.all(["balanced.json","infantry-artillery.json","all-cavalry.json","cavalry-artillery.json","infantry-heavy.json"].map(name => json('../../tests/fixtures/little-wars/' + name)))
const [balanced] = samples

test('changing a rule with an ongoing warning still explains the impact on selected guns', () => {
  const from = { id: 'little-wars', documentSchema: 1 }
  const previous = structuredClone(catalog)
  previous.guidance.crew = 3
  previous.guidance.infantryPerGun = [18, 25]
  const force = { ...create(), infantry: 12, guns: 5 }
  configure(previous)
  const before = inspect(force)
  configure(catalog)
  const after = inspect(force)
  assert.deepEqual(before.cost, after.cost)
  assert.equal(before.status, after.status)
  assert.match(before.findings.find(f => f.code === 'force.crew').message, /4 guns/)
  assert.match(after.findings.find(f => f.code === 'force.crew').message, /3 guns/)
  const { changes } = migrate(from, force, previous)
  assert.match(changes[0], /from 3 to 4/)
  assert.match(changes[1], /18–25 to 20–25/)
  assert.deepEqual(migrate(from, { ...force, guns: 0 }, previous).changes, [])
})

test('migration keeps selections and reports only affected profiles and prices', () => {
  const from = { id: 'little-wars', version: '1.0.0', documentSchema: 1 }
  const previous = structuredClone(catalog)
  assert.deepEqual(migrate(from, balanced, previous), { document: balanced, changes: [] })
  previous.pieces[0].description = 'Former profile'
  assert.deepEqual(migrate(from, balanced, previous).changes, ['Infantry profile changed.'])
  previous.pieces[0].price = 3
  assert.equal(migrate(from, balanced, previous).changes.length, 2)
  assert.deepEqual(migrate(from, samples[2], previous).changes, [])
  assert.throws(() => migrate({ ...from, documentSchema: 2 }, balanced, previous))
})

test('the five reference forces all total exactly 150 points', () => {
  assert.deepEqual(samples.map(f => [f.infantry, f.cavalry, f.guns]), [
    [60, 40, 3], [100, 0, 5], [0, 100, 0], [0, 80, 3], [110, 0, 4],
  ])
  for (const force of samples) {
    const before = structuredClone(force)
    const result = inspect(force)
    assert.equal(result.status, 'valid')
    assert.equal(result.cost.total, 300)
    assert.equal(result.cost.scale, 2)
    assert.deepEqual(inspect(force), result)
    assert.deepEqual(force, before)
  }
  assert.equal(inspect(balanced).summary.count, 103)
  assert.equal(timeFor(balanced, catalog.guidance), '6m 20s')
})

test('half-point differences are exact, incomplete and invalid forces are still readable', () => {
  const under = inspect({ ...balanced, cavalry: 39 })
  assert.equal(under.status, 'incomplete')
  assert.equal(points(under.cost.total), '148½')
  const over = inspect({ ...balanced, cavalry: 41 })
  assert.equal(over.status, 'invalid')
  assert.equal(points(over.cost.total), '151½')
  assert.equal(over.summary.count, 104)
  assert.equal(over.findings[0].message, 'Remove 1½ points to reach 150.')
  assert.equal(inspect(create()).status, 'incomplete')
  assert.equal(points(1), '½')
})

test('composition and gun crews are guidance only', () => {
  assert.deepEqual(inspect(balanced).findings, [])
  assert.equal(inspect(samples[2]).findings[0].code, 'force.proportions')
  const artilleryOnly = inspect({ ...create(), guns: 15 })
  assert.equal(artilleryOnly.status, 'valid')
  assert.ok(artilleryOnly.findings.some(f => f.code === 'force.crew' && f.severity === 'warning'))
})

test('invalid counts and structural errors are refused when loading or importing', () => {
  for (const key of ['infantry', 'cavalry', 'guns']) {
    for (const value of [undefined, null, NaN, 0.5, -1, countLimit + 1, '3', false]) {
      assert.throws(() => inspect({ ...balanced, [key]: value }), /whole number/)
    }
  }
  for (const value of [null, {}, { ...balanced, side: 'pink' }, { ...balanced, name: 1 },
    { ...balanced, name: 'bad\nname' }, { ...balanced, preset: 'unknown' }, { ...balanced, code: 'script' }]) {
    assert.throws(() => inspect(value))
  }
})
