import Ajv from 'ajv/dist/2020.js'
import { zipSync } from 'fflate'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { checkHistory } from './history.mjs'
import manifestSchema from './manifest.schema.json' with { type: 'json' }
import { subsystemChoices } from './subsystems.ts'
import { checkPrinting } from './printing.ts'
import { inspect } from './inspect.ts'

const validate = new Ajv({ allErrors: true }).compile(manifestSchema)
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const MB = 1024 * 1024

function check(condition, message) {
  if (!condition) throw new Error(message)
}

function safe(name) {
  return name.length <= 192 && name.split('/').every(part =>
    /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part) && !part.endsWith('.') &&
    !/^(con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part))
}

async function collect(root, prefix = '', files = Object.create(null)) {
  const entries = await readdir(join(root, prefix), { withFileTypes: true })
  for (const entry of entries) {
    const name = prefix + entry.name
    if (name === 'README.md' || name.endsWith('.test.mjs') || name === '.git') continue
    check(safe(name) && !entry.isSymbolicLink(), 'Unsafe package path ' + name)
    if (entry.isDirectory()) {
      await collect(root, name + '/', files)
    } else {
      check(entry.isFile() && /\.(?:m?js|json|css|svg|png|jpe?g|webp|avif|woff2|txt)$/.test(name),
        'Unsupported package file ' + name)
      check(name !== 'checksums.json', 'The packer generates checksums.json')
      const bytes = await readFile(join(root, name))
      check(bytes.length <= (name === 'manifest.json' ? 64 * 1024 : 12 * MB), name + ' is too large')
      files[name] = bytes
    }
  }
  return files
}

// This build-time smoke check executes trusted author source, never on the server.
// Copy just the public files to catch dependencies on local source or node_modules.
async function isolatedCheck(files, manifest) {
  const root = await mkdtemp(join(tmpdir(), 'lwmod-check-'))
  try {
    for (const [name, bytes] of Object.entries(files)) {
      const target = join(root, name)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, bytes)
    }
    const load = name => import(pathToFileURL(join(root, name)).href)
    const rules = await load(manifest.rules)
    const ui = await load(manifest.ui)
    for (const fn of ['create', 'inspect']) check(typeof rules[fn] === 'function', 'Missing rules export ' + fn)
    check(typeof ui.mount === 'function', 'Missing UI export mount')
    if (ui.printing !== undefined && manifest.capabilities?.includes('print')) checkPrinting(ui.printing)
    if (manifest.capabilities?.some(flag => flag === 'migrate' || flag === 'auto-migrate')) {
      check(typeof rules.migrate === 'function', 'Missing migrate export')
    }
    rules.configure?.(JSON.parse(files[manifest.catalog]))
    for (const { id, card } of subsystemChoices(rules)) {
      if (card) check(files[card]?.length, 'Missing subsystem card ' + card)
      inspect(rules, rules.create({ subsystem: id }))
    }
    for (const document of [rules.create({}), ...(manifest.examples ?? []).map(path => JSON.parse(files[path]))]) {
      inspect(rules, document)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

export async function packDirectory(directory) {
  const files = await collect(resolve(directory))
  check(files['manifest.json'], 'Missing manifest.json')
  const m = JSON.parse(files['manifest.json'])
  check(validate(m), 'Invalid manifest.json ' + JSON.stringify(validate.errors))
  checkHistory(m)
  for (const value of [m.title, ...Object.values(m.labels)]) {
    check(Buffer.byteLength(value) <= 96 && !/\p{Cc}/u.test(value), 'Invalid label ' + value)
  }
  const names = Object.keys(files).sort()
  check(names.length < 2048, 'Too many files')
  const paths = new Set(['checksums.json'])
  for (const name of names) {
    check(!paths.has(name.toLowerCase()), 'Duplicate path ' + name)
    paths.add(name.toLowerCase())
  }
  for (const [path, ext] of [[m.rules, '.mjs'], [m.catalog, '.json'], [m.styles, '.css'], [m.ui, '.mjs'],
    ...(m.examples ?? []).map(path => [path, '.json'])]) {
    check(files[path] && path.endsWith(ext) && path !== 'manifest.json', 'Missing or invalid asset ' + path)
  }
  await isolatedCheck(files, m)
  const inventory = Object.fromEntries(names.map(name => [name, sha256(files[name])]))
  const entries = Object.fromEntries(names.map(name => [name, files[name]]))
  entries['checksums.json'] = Buffer.from(JSON.stringify(inventory))
  check(Object.values(entries).reduce((sum, bytes) => sum + bytes.length, 0) <= 64 * MB, 'Package exceeds 64 MiB')
  const archive = zipSync(entries, { level: 9, mtime: new Date(2000, 0, 1) })
  check(archive.length <= 24 * MB, 'Archive exceeds 24 MiB')
  return archive
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , source, output] = process.argv
  check(source && output?.endsWith('.lwmod'), 'Usage: node sdk/pack.mjs <source> <output.lwmod>')
  const bytes = await packDirectory(source)
  await mkdir(dirname(resolve(output)), { recursive: true })
  await writeFile(output, bytes)
  console.log(output, bytes.length + ' bytes', sha256(bytes))
}
