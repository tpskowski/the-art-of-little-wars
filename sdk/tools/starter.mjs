// Development commands for trusted generated modules. Run from the module root.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseHTML } from 'linkedom'
import { packDirectory } from '../pack.mjs'
import { api, startServer } from '../../tests/server.mjs'
import { checkManifest, checksum, digest, inspectArchive } from './archive.mjs'
import { verifyMigrations } from './migrations.mjs'

const host = resolve(import.meta.dirname, '../..')
const json = async name => JSON.parse(await readFile(name, 'utf8'))

async function build(manifest, verify) {
  const stage = await mkdtemp(join(tmpdir(), 'alw-stage-'))
  try {
    await cp('src', stage, { recursive: true })
    await cp('manifest.json', join(stage, 'manifest.json'), { force: false, errorOnExist: true })
    const bytes = Buffer.from(await packDirectory(stage))
    if (verify) await verifyMigrations(stage, manifest)
    return bytes
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

async function roundTrip(bytes, manifest) {
  const target = resolve(host, process.env.CARGO_TARGET_DIR || 'target', 'debug')
  await access(join(target, process.platform === 'win32' ? 'little-wars.exe' : 'little-wars')).catch(() => {
    throw Error('Build the debug host with node tools/cargo.mjs build in ' + host + ' or set CARGO_TARGET_DIR.')
  })
  const { document, Event } = parseHTML('<body><main></main></body>')
  Object.assign(globalThis, { document, Event })
  const { scenario } = await import(pathToFileURL(resolve('tests/scenario.mjs')).href)
  const { initial, edited, inspect } = await scenario(document.querySelector('main'))
  assert.notDeepEqual(initial, edited, 'Scenario must edit a draft')
  function payload(doc) {
    const { summary, status, cost } = inspect(doc)
    return { document: doc, summary: { ...summary, status, cost } }
  }
  const data = await mkdtemp(join(tmpdir(), 'alw-library-'))
  let server
  try {
    const credentials = { username: 'tester', password: 'local test password' }
    server = await startServer(data, [], target)
    const admin = api(server.base, (await api(server.base)('setup', 'POST', credentials)).cookie)
    const release = (await admin('admin/releases', 'POST', bytes)).data
    assert.equal(release.digest, digest(bytes))
    assert.equal(release.enabled, true)
    await admin(release.assetBase + manifest.ui)
    const roster = (await admin('rosters', 'POST', { releaseDigest: release.digest, ...payload(initial) }, 201)).data
    const path = 'rosters/' + roster.id
    await admin(path, 'PUT', payload(edited), 200, roster.revision)
    await server.stop()
    server = await startServer(data, [], target)
    const user = api(server.base, (await api(server.base)('login', 'POST', credentials)).cookie)
    assert.deepEqual((await user(path)).data.document, edited)
    console.log('Passed installation, edit, save and reopen after restart')
  } finally {
    await server?.stop()
    await rm(data, { recursive: true, force: true, maxRetries: 3 })
  }
}

async function preserve(path, content) {
  try {
    await writeFile(path, content, { flag: 'wx' })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    if (!(await readFile(path)).equals(Buffer.from(content))) throw Error('Immutable release differs at ' + path + '. Increment the version.')
  }
}

export async function run(command) {
  if (command === 'typecheck') {
    execFileSync(process.execPath, [join(host, 'node_modules/typescript/bin/tsc'), '-p', '.'], { stdio: 'inherit' })
    return
  }
  const manifest = await json('manifest.json')
  checkManifest(manifest)
  assert.ok(manifest.capabilities?.includes('auto-migrate'), 'New modules must support auto-migrate')
  const { id, version } = manifest
  assert.ok(manifest.history?.some(entry => entry.version === version), 'Add release notes for ' + version)
  const lock = await json('package-lock.json')
  for (const pkg of [await json('package.json'), lock, lock.packages['']]) {
    assert.equal(pkg.version, version, 'Synchronize manifest and npm versions')
  }
  const name = id + '.lwmod'
  const path = join('dist', name)
  const bytes = await build(manifest, command !== 'build')
  const sum = checksum(bytes, name)
  assert.deepEqual(inspectArchive(bytes, id, version), manifest)
  if (command === 'build') {
    await mkdir('dist', { recursive: true })
    await writeFile(path, bytes)
    await writeFile(path + '.sha256', sum)
    return console.log(path, sum.trim())
  }
  assert.ok(bytes.equals(await readFile(path)), 'Stale package. Run npm run build.')
  assert.equal(await readFile(path + '.sha256', 'utf8'), sum)
  if (command === 'package') return console.log('Verified reproducible package and inventory')
  if (command !== 'host' && command !== 'release') throw Error('Unknown starter command')
  await roundTrip(bytes, manifest)
  if (command === 'release') {
    const folder = join('releases', version)
    await mkdir(folder, { recursive: true })
    await preserve(join(folder, name), bytes)
    await preserve(join(folder, name + '.sha256'), sum)
    console.log('Retained', folder, sum.trim())
  }
}
