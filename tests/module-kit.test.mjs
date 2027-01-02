import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { checksum } from '../sdk/tools/archive.mjs'
import { earlierVersion } from '../sdk/tools/migrations.mjs'
import { unzipSync } from 'fflate'

const host = resolve(import.meta.dirname, '..')
const create = join(host, 'sdk/tools/create-module.mjs')
const check = join(host, 'sdk/tools/check-module.mjs')
function run(cwd, ...args) {
  try {
    return execFileSync(process.execPath, args, { cwd, encoding: 'utf8', windowsHide: true, stdio: 'pipe' })
  } catch (error) {
    throw Error(error.stdout + error.stderr, { cause: error })
  }
}
async function project(t, mode) {
  await mkdir(join(host, '.work'), { recursive: true })
  const folder = await mkdtemp(join(host, '.work/module-kit-'))
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }))
  const dir = join(folder, 'sample project')
  const generate = (id = 'tiny', title = 'Tiny "Forces"') =>
    run(host, create, '--id', id, '--title', title, '--destination', dir, mode)
  generate()
  return { dir, generate, audit: () => run(host, check, dir) }
}

test('planning kit stays portable and refuses invalid inputs and overwrites', async t => {
  const { dir, generate, audit } = await project(t, '--plan-only')
  assert.match(audit(), /planning[\s\S]*0 errors, 0 warnings/)
  assert.match(await readFile(join(dir, '.gitattributes'), 'utf8'), /^tests\/migrations\/\*\.json linguist-generated=true$/m)
  assert.equal(existsSync(join(dir, 'manifest.json')), false)
  assert.equal(existsSync(join(dir, 'package.json')), false)
  assert.match(await readFile(join(dir, 'AGENTS.md'), 'utf8'), /\.\.\/.*sdk\/docs\/MODULE_STANDARD/)
  assert.match(await readFile(join(dir, 'PLAN.md'), 'utf8'), /\.\.\/.*sdk\/README.md#editor-theme/)
  assert.match(await readFile(join(dir, 'PLAN.md'), 'utf8'), /README.md#configurable-printing/)
  const guide = join(dir, 'README.md')
  assert.match(await readFile(guide, 'utf8'), /direct HTTPS link[\s\S]*enabled immediately[\s\S]*Update/)
  await appendFile(guide, '\nChoose **Make default**.\n')
  assert.match(audit(), /TIP Refresh the installation guide/)
  assert.throws(() => generate(), /already exists/)
  assert.throws(() => generate('../bad'), /Invalid module ID/)
  assert.throws(() => generate('con'), /Invalid module ID/)
  assert.throws(() => generate('tiny', 'a\nb'), /nonempty title/)
  assert.throws(() => run(host, create, '--starter', '--plan-only'), /module:create/)
})

test('static checks never invoke scripts and distinguish absent releases from corrupt metadata', async t => {
  const { dir, audit } = await project(t, '--starter')
  const styles = await readFile(join(dir, 'src/style.css'), 'utf8')
  assert.match(styles, /var\(--alw-paper, var\(--paper\)\)/)
  const path = join(dir, 'package.json')
  const pkg = JSON.parse(await readFile(path))
  pkg.scripts.check = 'node -e "require(\'fs\').writeFileSync(\'ran\',\'bad\')"'
  delete pkg.scripts.typecheck
  await writeFile(path, JSON.stringify(pkg))
  const report = audit()
  assert.match(report, /WARNING Add npm script typecheck/)
  assert.match(report, /WARNING No retained release/)
  assert.equal(existsSync(join(dir, 'ran')), false)
  await writeFile(path, JSON.stringify({ ...pkg, version: '2.0.0' }))
  assert.throws(audit, /Synchronize package.json/)
  const manifest = join(dir, 'manifest.json')
  const original = JSON.parse(await readFile(manifest))
  assert.deepEqual(original.capabilities, ['auto-migrate', 'print'])
  assert.match(styles, /@media print/)
  assert.match(await readFile(join(dir, 'README.md'), 'utf8'), /#shared-print-styles/)
  assert.match(await readFile(join(dir, 'src/ui.mjs'), 'utf8'), /alw-print-header/)
  assert.equal(original.history[0].version, original.version)
  await writeFile(manifest, JSON.stringify({ ...original, history: [] }))
  assert.throws(audit, /Include firstSupportedVersion in version history/)
  await writeFile(manifest, JSON.stringify({ ...original, history: [...original.history, ...original.history] }))
  assert.throws(audit, /Invalid version history/)
  await writeFile(manifest, JSON.stringify({ ...original, capabilities: ['migrate'] }))
  assert.throws(audit, /requires auto-migrate/)
  assert.throws(() => run(dir, 'tools/module.mjs', 'build'), /must support auto-migrate/)
  await writeFile(manifest, JSON.stringify({ ...JSON.parse(await readFile(manifest)), hostApi: 9 }))
  assert.throws(audit, /hostApi/)
})

test('a new release must preserve historical selections, status and change messages', async t => {
  assert.ok(earlierVersion('1.9.0', '1.10.0'))
  assert.ok(earlierVersion('1.0.0-rc.1', '1.0.0'))
  assert.ok(!earlierVersion('1.0.0', '1.0.0-rc.1'))
  assert.ok(!earlierVersion('1.0.0+one', '1.0.0+two'))
  const { dir, audit } = await project(t, '--starter')
  const tool = command => run(dir, 'tools/module.mjs', command)
  tool('build')
  const folder = join(dir, 'releases/0.1.0')
  await mkdir(folder, { recursive: true })
  for (const file of ['tiny.lwmod', 'tiny.lwmod.sha256']) await copyFile(join(dir, 'dist', file), join(folder, file))
  for (const file of ['manifest.json', 'package.json', 'package-lock.json']) {
    const path = join(dir, file)
    const data = JSON.parse(await readFile(path))
    data.version = '0.3.0'
    if (file === 'manifest.json') data.history.push({ version: data.version, notes: 'Updated rules.' })
    if (data.packages) data.packages[''].version = data.version
    await writeFile(path, JSON.stringify(data))
  }
  tool('build')
  assert.match(tool('package'), /Verified migration from 0.1.0/)
  const cases = join(dir, 'tests/migrations/0.1.0.json')
  await copyFile(join(dir, 'tests/migrations/guard.json'), cases)
  await rm(join(dir, 'tests/migration-fixtures.json'))
  assert.match(audit(), /0 errors/)
  assert.match(tool('package'), /Verified migration from 0.1.0/)
  const [original] = JSON.parse(await readFile(cases))
  await writeFile(cases, '[]')
  assert.throws(audit, /Add migration fixtures for 0.1.0/)
  assert.throws(() => tool('release'), /Missing migration cases/)
  assert.equal(existsSync(join(dir, 'releases/0.3.0')), false)
  for (const [change, message] of [
    [{ expected: {} }, /Migrated document differs/],
    [{ changes: ['Weapon changed'] }, /Changes differ/],
    [{ status: 'invalid' }, /Status differs/],
  ]) {
    await writeFile(cases, JSON.stringify([{ ...original, ...change }]))
    assert.throws(() => tool('package'), message)
  }
})

test('shared cases still exercise each source catalog, identity and checksum', async t => {
  const { dir, audit } = await project(t, '--starter')
  const tool = command => run(dir, 'tools/module.mjs', command)
  const mapping = join(dir, 'tests/migration-fixtures.json')
  const map = groups => writeFile(mapping, JSON.stringify(groups))
  const shared = { fixture: 'guard.json', versions: ['0.1.0', '0.1.1'] }
  const sums = {}
  for (const version of ['0.1.0', '0.1.1', '0.1.2', '0.1.3']) {
    for (const file of ['manifest.json', 'package.json', 'package-lock.json']) {
      const path = join(dir, file)
      const data = JSON.parse(await readFile(path))
      if (data.version === version) continue
      data.version = version
      if (data.history) data.history.push({ version, notes: 'Updated.' })
      if (data.packages) data.packages[''].version = version
      await writeFile(path, JSON.stringify(data))
    }
    if (version === '0.1.3') break
    await writeFile(join(dir, 'src/catalog.json'), JSON.stringify({ version }))
    tool('build')
    const folder = join(dir, 'releases', version)
    await mkdir(folder, { recursive: true })
    for (const file of ['tiny.lwmod', 'tiny.lwmod.sha256'])
      await copyFile(join(dir, 'dist', file), join(folder, file))
    sums[version] = (await readFile(join(folder, 'tiny.lwmod.sha256'), 'utf8')).slice(0, 64)
  }
  const rules = join(dir, 'src/rules.mjs')
  await writeFile(rules, (await readFile(rules, 'utf8'))
    .replace('migrate(from, document)', 'migrate(from, document, previous)')
    .replace('changes: []', 'changes: previous.version === from.version && (' + JSON.stringify(sums) +
      ')[from.version] === from.digest ? (from.version === "0.1.2" ? ["Updated"] : []) : ["Wrong source"]'))
  tool('build')
  const legacy = join(dir, 'tests/migrations/0.1.2.json')
  const [item] = JSON.parse(await readFile(join(dir, 'tests/migrations/guard.json')))
  await writeFile(legacy, JSON.stringify([{ ...item, changes: ['Updated'] }]))
  await map([shared])
  assert.match(audit(), /3 verified archives, 0 errors/)
  const output = tool('package')
  for (const version of Object.keys(sums)) assert.ok(output.includes('Verified migration from ' + version))
  for (const [groups, error] of [
    [[shared, shared], /ambiguous migration fixtures for 0.1.0/],
    [[shared, { ...shared, versions: ['0.1.2'] }], /ambiguous migration fixtures for 0.1.2/],
    [[{ ...shared, versions: ['0.9.9'] }], /unknown source version/],
    [[{ ...shared, fixture: '../guard.json' }], /invalid fixture name/],
    [[{ ...shared, fixture: 'missing.json' }], /missing.json/],
    [[{ ...shared, versions: ['0.1.0'] }], /Add migration fixtures for 0.1.1/],
    [{}, /must be an array/],
  ]) {
    await map(groups)
    assert.throws(audit, error)
    assert.throws(() => tool('package'), error)
  }
  const config = join(dir, 'alw.json')
  const settings = JSON.parse(await readFile(config))
  assert.equal(settings.firstSupportedVersion, '0.1.0')
  const baseline = version => writeFile(config, JSON.stringify({ ...settings, firstSupportedVersion: version }))
  await map([])
  await baseline('9.9.9')
  assert.throws(audit, /firstSupportedVersion/)
  assert.throws(() => tool('package'), /firstSupportedVersion/)
  await baseline('0.1.2')
  assert.match(audit(), /3 verified archives, 0 errors/)
  const reset = tool('package')
  assert.match(reset, /Verified migration from 0.1.2/)
  assert.doesNotMatch(reset, /Verified migration from 0.1.[01]/)
  await writeFile(join(dir, 'releases/0.1.1/tiny.lwmod.sha256'), 'wrong')
  assert.throws(() => tool('package'), /sidecar mismatch for 0.1.1/)
  await rm(join(dir, 'releases/0.1.2'), { recursive: true })
  assert.throws(audit, /Missing supported release 0.1.2/)
  assert.throws(() => tool('package'), /Missing supported release 0.1.2/)
})

test('artwork is optional and the checker flags a mislabeled JPEG', async t => {
  const { dir, audit } = await project(t, '--starter')
  await writeFile(join(dir, 'src/assets/library/list-logo.png'), '[]')
  await writeFile(join(dir, 'src/assets/library/subsystems/field.png'), '[]')
  await writeFile(join(dir, 'src/assets/library/logo.png'), 'invalid image')
  await writeFile(join(dir, 'src/assets/library/banner.jpg'), 'invalid image')
  run(dir, 'tools/module.mjs', 'build')
  const folder = join(dir, 'releases/0.1.0')
  await mkdir(folder, { recursive: true })
  for (const name of ['tiny.lwmod', 'tiny.lwmod.sha256'])
    await copyFile(join(dir, 'dist', name), join(folder, name))
  assert.match(audit(), /list-logo.png does not have a PNG signature/)
  assert.match(audit(), /subsystems\/field.png does not have a PNG signature/)
  assert.match(audit(), /logo.png does not have a PNG signature/)
  assert.match(audit(), /banner.jpg does not have a JPEG signature/)
})

test('starter builds, edits, saves, reopens and retains immutable, auditable archives', async t => {
  const { dir, audit } = await project(t, '--starter')
  const tool = command => run(dir, 'tools/module.mjs', command)
  const artwork = join(dir, 'src/assets/library/card.jpg')
  await copyFile(join(host, 'modules/little-wars/assets/library/card.jpg'), artwork)
  tool('typecheck')
  run(dir, '--test', 'tests/rules.test.mjs')
  tool('build')
  tool('package')
  assert.match(tool('release'), /reopen after restart/)
  assert.match(audit(), /1 verified archive, 0 errors, 0 warnings/)
  await appendFile(join(dir, '.gitignore'), '\n*.lwmod\n')
  assert.match(audit(), /appears to exclude releases/)
  const file = join(dir, 'releases/0.1.0/tiny.lwmod')
  const original = await readFile(file)
  const files = unzipSync(original)
  assert.match(Buffer.from(files['rules.mjs']).toString(), /function migrate/)
  assert.deepEqual(Buffer.from(files['assets/library/card.jpg']), await readFile(artwork))
  await appendFile(join(dir, 'src/style.css'), '\nlabel { margin: 1em }\n')
  assert.throws(() => tool('package'), /Stale package/)
  tool('build')
  assert.throws(() => tool('release'), /Immutable release differs/)
  assert.deepEqual(await readFile(file), original)
  const older = join(dir, 'releases/0.0.1/tiny.lwmod')
  await mkdir(join(dir, 'releases/0.0.1'))
  await copyFile(file, older)
  await writeFile(older + '.sha256', checksum(original, 'tiny.lwmod'))
  assert.throws(audit, /Wrong version in archive/)
  await writeFile(file + '.sha256', 'wrong')
  assert.throws(audit, /sidecar mismatch/)
})
