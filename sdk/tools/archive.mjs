import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'
import Ajv from 'ajv/dist/2020.js'
import { checkHistory } from '../history.mjs'
import schema from '../manifest.schema.json' with { type: 'json' }

const validate = new Ajv({ allErrors: true }).compile(schema)
export const digest = bytes => createHash('sha256').update(bytes).digest('hex')
export const checksum = (bytes, name) => digest(bytes) + '  ' + name + '\n'

export function checkManifest(manifest) {
  if (!validate(manifest)) throw Error(validate.errors.map(e => e.instancePath + ' ' + e.message).join(', '))
  checkHistory(manifest)
  for (const label of [manifest.title, ...Object.values(manifest.labels)]) {
    if (Buffer.byteLength(label) > 96 || /\p{Cc}/u.test(label)) throw Error('Invalid manifest label')
  }
}

// Static consistency check. Only the Rust installer decides whether to accept a ZIP.
export function inspectArchive(bytes, id, version, warn = () => {}, suggest) {
  const names = new Set()
  let total = 0
  assert.ok(bytes.length <= 24 * 1024 ** 2, 'Archive exceeds 24 MiB')
  const files = unzipSync(bytes, { filter({ name, originalSize }) {
    const limit = name === 'manifest.json' ? 65536 : name === 'checksums.json' ? 1048576 : 12 * 1024 ** 2
    total += originalSize
    assert.ok(names.size < 2048 && originalSize <= limit && total <= 64 * 1024 ** 2, 'Archive exceeds SDK limits')
    assert.ok(!names.has(name.toLowerCase()), 'Duplicate asset ' + name)
    names.add(name.toLowerCase())
    return true
  } })
  function json(name) {
    assert.ok(Object.hasOwn(files, name), 'Missing ' + name)
    return JSON.parse(new TextDecoder().decode(files[name]))
  }
  const manifest = json('manifest.json')
  checkManifest(manifest)
  assert.equal(manifest.id, id, 'Wrong module ID in archive')
  assert.equal(manifest.version, version, 'Wrong version in archive')
  const inventory = json('checksums.json')
  for (const name of ['assets/library/card.jpg', 'assets/library/banner.jpg']) {
    const image = files[name]
    if (image && (image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff))
      warn(name + ' does not have a JPEG signature in ' + version)
    if (!image && names.has(name)) warn('Use the exact lowercase artwork path ' + name + ' in ' + version)
  }
  const logos = ['logo.png', 'list-logo.png', 'list-logo-dark.png'].map(file => 'assets/library/' + file)
  for (const name of names) {
    if (/^assets\/library\/subsystems\/[^/]+\.png$/.test(name)) logos.push(name)
  }
  for (const logo of logos) {
    if (files[logo] && !Buffer.from(files[logo].subarray(0, 8)).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
      warn(logo + ' does not have a PNG signature in ' + version)
    if (!files[logo] && names.has(logo)) warn('Use the exact lowercase artwork path ' + logo + ' in ' + version)
  }
  delete files['checksums.json']
  assert.deepEqual(inventory, Object.fromEntries(Object.entries(files).map(([k, v]) => [k, digest(v)])), 'Incorrect archive inventory')
  for (const key of ['rules', 'ui', 'styles', 'catalog']) {
    assert.ok(Object.hasOwn(files, manifest[key]), 'Missing ' + manifest[key])
  }
  json(manifest.catalog)
  const styles = new TextDecoder().decode(files[manifest.styles])
  if (suggest && !/var\(\s*--(?:alw-|paper|ink|serif|sans)/.test(styles))
    suggest('Consider shared editor theme variables. See sdk/README.md#editor-theme.')
  if (suggest && manifest.capabilities?.includes('print') && !/@media[^{}]*print/i.test(styles))
    suggest('Check the fallback print stylesheet for older hosts. See sdk/README.md#configurable-printing.')
  if (suggest && !manifest.capabilities?.includes('print') && /\bdata-alw-print\b|\.alw-print-/.test(styles))
    suggest('Declare the print capability to enable configurable print styles. See sdk/README.md#shared-print-styles.')
  for (const example of manifest.examples ?? []) json(example)
  return manifest
}
