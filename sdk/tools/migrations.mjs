import assert from 'node:assert/strict'
import { readFile, readdir, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { unzipSync } from 'fflate'
import { migrate } from '../inspect.ts'
import { checksum, digest, inspectArchive } from './archive.mjs'

import { earlierVersion } from '../history.mjs'
export { earlierVersion }

// The support boundary belongs to the checkout. Published packages stay immutable.
export async function supportedSources(root, entries, manifest) {
  let config
  try { config = JSON.parse(await readFile(join(root, 'alw.json'), 'utf8')) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  const first = config?.firstSupportedVersion
  if (first === undefined) return () => true
  const floor = manifest.history?.find(item => item.version === first)
  assert.ok(floor, 'Include firstSupportedVersion in version history: ' + first)
  const supported = item => !earlierVersion(item.version, first, item.epoch, floor.epoch)
  const retained = new Set(entries.filter(entry => entry.isDirectory()).map(entry => entry.name))
  for (const item of manifest.history) {
    if (supported(item) && item.version !== manifest.version)
      assert.ok(retained.has(item.version), 'Missing supported release ' + item.version)
  }
  return supported
}

export function checkFixtures(items, file) {
  assert.ok(Array.isArray(items) && items.length, 'Missing migration cases in ' + file)
  const object = value => value && typeof value === 'object' && !Array.isArray(value)
  for (const item of items) {
    assert.ok(object(item?.document) && object(item.expected) &&
      Array.isArray(item.changes) && item.changes.every(line => typeof line === 'string' && line.trim()) &&
      ['valid', 'invalid', 'needs-review', 'incomplete'].includes(item.status), 'Invalid migration case in ' + file)
  }
}

// The optional map lists exact source versions. Resolve it once, but read
// fresh cases for each archive so no migration can affect another run.
export async function migrationFixtures(root, entries, current) {
  const versions = new Set(entries.filter(entry => entry.isDirectory()).map(entry => entry.name))
  versions.add(current)
  const mapping = 'tests/migration-fixtures.json'
  const directory = join(root, 'tests/migrations')
  const files = new Map()
  async function json(path) {
    try {
      if (!(await lstat(path)).isFile()) throw Error('Expected a regular file')
      return JSON.parse(await readFile(path, 'utf8'))
    } catch (error) { throw Error(path + ' — ' + error.message, { cause: error }) }
  }
  async function exists(path) {
    try { await lstat(path); return true }
    catch (error) { if (error.code === 'ENOENT') return false; throw error }
  }
  async function load(version) {
    const file = join(directory, files.get(version) ?? version + '.json')
    try {
      const items = await json(file)
      checkFixtures(items, file)
      return { file, items }
    } catch (error) {
      throw Error('Add migration fixtures for ' + version + '. ' + error.message, { cause: error })
    }
  }
  const path = join(root, mapping)
  if (await exists(path)) {
    const groups = await json(path)
    assert.ok(Array.isArray(groups), mapping + ' must be an array')
    for (const group of groups) {
      const { fixture, versions: sources } = group ?? {}
      assert.ok(typeof fixture === 'string' && /^[a-z][a-z0-9-]*\.json$/.test(fixture),
        mapping + ' — invalid fixture name ' + fixture)
      assert.ok(Array.isArray(sources) && sources.length, mapping + ' — missing versions for ' + fixture)
      for (const version of sources) {
        assert.ok(versions.has(version), mapping + ' — unknown source version ' + version)
        if (files.has(version) || await exists(join(directory, version + '.json')))
          throw Error(mapping + ' — ambiguous migration fixtures for ' + version)
        files.set(version, fixture)
      }
      await load(sources[0])
    }
  }
  return load
}

// Only run the trusted candidate. Read historical catalogs as data from their
// retained archives and compare against independently authored expected lists.
export async function verifyMigrations(stage, manifest) {
  const entries = await readdir('releases', { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const supported = await supportedSources('.', entries, manifest)
  const fixtures = await migrationFixtures('.', entries, manifest.version)
  if (!entries.length) return
  const rules = await import(pathToFileURL(join(stage, manifest.rules)).href)
  rules.configure?.(JSON.parse(await readFile(join(stage, manifest.catalog))))
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === manifest.version) continue
    const name = manifest.id + '.lwmod'
    const path = join('releases', entry.name, name)
    const bytes = await readFile(path)
    const old = inspectArchive(bytes, manifest.id, entry.name)
    if (!earlierVersion(old.version, manifest.version, old.epoch, manifest.epoch)) continue
    assert.equal((await readFile(path + '.sha256', 'utf8')).replace(/\r\n$/, '\n'), checksum(bytes, name),
      'SHA-256 sidecar mismatch for ' + entry.name)
    const catalog = unzipSync(bytes, { filter: file => file.name === old.catalog })[old.catalog]
    const previous = JSON.parse(new TextDecoder().decode(catalog))
    if (!supported(old)) continue
    if (manifest.history) assert.ok(manifest.history.some(item => item.version === old.version && (item.epoch ?? 0) === (old.epoch ?? 0)),
      'Missing release notes for ' + old.version)
    const { id, title, version, documentSchema } = old
    const from = { id, title, version, documentSchema, digest: digest(bytes) }
    const { file, items } = await fixtures(version)
    for (const [index, item] of items.entries()) {
      const result = migrate(rules, from, item.document, previous)
      const label = version + ' via ' + file + ' case ' + (index + 1)
      assert.deepEqual(result.document, item.expected, 'Migrated document differs in ' + label)
      assert.deepEqual(result.changes, item.changes, 'Changes differ in ' + label)
      assert.equal(result.report.status, item.status, 'Status differs in ' + label)
    }
    console.log('Verified migration from ' + version + ' (' + items.length + ' cases)')
  }
}
