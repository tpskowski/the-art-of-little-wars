import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { unzipSync } from 'fflate'
import { migrate } from '../inspect.ts'
import { checksum, digest, inspectArchive } from './archive.mjs'

import { earlierVersion } from '../history.mjs'
export { earlierVersion }

export function checkFixtures(items, file) {
  assert.ok(Array.isArray(items) && items.length, 'Missing migration cases in ' + file)
  const object = value => value && typeof value === 'object' && !Array.isArray(value)
  for (const item of items) {
    assert.ok(object(item?.document) && object(item.expected) &&
      Array.isArray(item.changes) && item.changes.every(line => typeof line === 'string' && line.trim()) &&
      ['valid', 'invalid', 'needs-review', 'incomplete'].includes(item.status), 'Invalid migration case in ' + file)
  }
}

// Only run the trusted candidate. Read historical catalogs as data from their
// retained archives and compare against independently authored expected lists.
export async function verifyMigrations(stage, manifest) {
  const entries = await readdir('releases', { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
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
    if (manifest.history) assert.ok(manifest.history.some(item => item.version === old.version && (item.epoch ?? 0) === (old.epoch ?? 0)),
      'Missing release notes for ' + old.version)
    assert.equal((await readFile(path + '.sha256', 'utf8')).replace(/\r\n$/, '\n'), checksum(bytes, name))
    const catalog = unzipSync(bytes, { filter: file => file.name === old.catalog })[old.catalog]
    const previous = JSON.parse(new TextDecoder().decode(catalog))
    const { id, title, version, documentSchema } = old
    const from = { id, title, version, documentSchema, digest: digest(bytes) }
    const file = join('tests', 'migrations', version + '.json')
    const items = JSON.parse(await readFile(file))
    checkFixtures(items, file)
    for (const [index, item] of items.entries()) {
      const result = migrate(rules, from, item.document, previous)
      const label = file + ' case ' + (index + 1)
      assert.deepEqual(result.document, item.expected, 'Migrated document differs in ' + label)
      assert.deepEqual(result.changes, item.changes, 'Changes differ in ' + label)
      assert.equal(result.report.status, item.status, 'Status differs in ' + label)
    }
    console.log('Verified migration from ' + version + ' (' + items.length + ' cases)')
  }
}
