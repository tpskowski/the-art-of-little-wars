import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { configure, countLimit, create, inspect, points, timeFor } from './rules.mjs'

const json = async path => JSON.parse(await readFile(new URL(path, import.meta.url)))
const catalog = await json('catalog.json')
configure(catalog)
const manifest = await json('manifest.json')
const samples = await Promise.all(manifest.examples.map(json))
const [balanced] = samples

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
