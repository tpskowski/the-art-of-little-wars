import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { checkVersion, nextVersion, reusableArtifact, stamp } from '../tools/release.mjs'
import { checkDemo, checkSystem } from '../tools/release-guards.mjs'

test('a published game version always resolves to identical archive bytes', () => {
  const bytes = Buffer.from('published')
  const name = 'little-wars-1.0.5.lwmod'
  const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
  const assets = [{ name, digest }]
  checkDemo('1.0.5', bytes, assets)
  checkDemo('1.0.6', Buffer.from('changed'), assets)
  assert.throws(() => checkDemo('1.0.5', Buffer.from('changed'), assets), /bump the game version/)
  assert.throws(() => checkDemo('1.0.5', bytes, [{ name }]), /digest/)
})

test('system releases advance by epoch and protect all tagged archives and checksums', t => {
  const root = mkdtempSync(join(tmpdir(), 'alw-tags-'))
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' })
  const write = (name, content) => writeFileSync(join(root, name), content)
  function commit(version, epoch = 0) {
    write('manifest.json', JSON.stringify({ id: 'fleet', version, epoch }))
    git('add', '.')
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
      'commit', '--no-gpg-sign', '--allow-empty', '-m', version)
  }
  git('init', '-q')
  const archive = 'releases/1.0.4/fleet.lwmod'
  mkdirSync(join(root, 'releases/1.0.4'), { recursive: true })
  write(archive, 'original')
  write(archive + '.sha256', 'original checksum')
  commit('1.0.4')
  assert.equal(checkSystem(root), true)
  git('tag', 'v1.0.4')
  assert.equal(checkSystem(root), false)
  commit('1.0.4')
  assert.equal(checkSystem(root), false)
  commit('0.1.5')
  assert.throws(() => checkSystem(root), /newer than v1.0.4/)
  commit('0.1.5', 1)
  assert.equal(checkSystem(root), true)
  git('tag', '0.1.5')
  commit('2.0.0')
  assert.throws(() => checkSystem(root), /epoch 1/)
  commit('0.1.6', 1)
  assert.equal(checkSystem(root), true)
  write(archive + '.sha256', 'replacement')
  commit('0.1.6', 1)
  assert.throws(() => checkSystem(root), /fleet\.lwmod\.sha256/)
  write(archive + '.sha256', 'original checksum')
  rmSync(join(root, archive))
  commit('0.1.6', 1)
  assert.throws(() => checkSystem(root), /fleet\.lwmod/)
})

test('a reset retires only pre-baseline packages and permanently pins version and epoch', t => {
  const root = mkdtempSync(join(tmpdir(), 'alw-baseline-'))
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' })
  const write = (name, value) => writeFileSync(join(root, name), JSON.stringify(value))
  const history = [{ version: '2.0.0' }, { version: '0.1.0', epoch: 1 }]
  function commit() {
    write('manifest.json', { id: 'fleet', version: '0.1.0', epoch: 1, history })
    git('add', '.')
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
      'commit', '--no-gpg-sign', '-m', 'test')
  }
  git('init', '-q')
  for (const { version } of history) {
    mkdirSync(join(root, 'releases', version), { recursive: true })
    write('releases/' + version + '/fleet.lwmod', version)
    write('releases/' + version + '/fleet.lwmod.sha256', version)
  }
  write('alw.json', { sdk: '../sdk' })
  commit()
  git('tag', 'v0.1.0')
  rmSync(join(root, 'releases/2.0.0'), { recursive: true })
  write('alw.json', { firstSupportedVersion: '0.1.0' })
  commit()
  assert.equal(checkSystem(root), false)
  write('alw.json', { firstSupportedVersion: '2.0.0' })
  commit()
  assert.throws(() => checkSystem(root), /Keep firstSupportedVersion/)
  rmSync(join(root, 'alw.json'))
  commit()
  assert.throws(() => checkSystem(root), /Keep firstSupportedVersion/)
  write('alw.json', { firstSupportedVersion: '0.1.0' })
  history[1].epoch = 2
  commit()
  assert.throws(() => checkSystem(root), /original epoch/)
  history[1].epoch = 1
  rmSync(join(root, 'releases/0.1.0/fleet.lwmod'))
  commit()
  assert.throws(() => checkSystem(root), /fleet\.lwmod/)
})

test('release numbers advance numerically and respect deliberate version bumps', () => {
  const tags = ['v0.1.9', '0.1.10', 'v2.0.0-beta.1', 'game-v5.0.0']
  assert.equal(nextVersion('0.1.9', [], []), '0.1.9')
  assert.equal(nextVersion('0.1.9', tags, []), '0.1.11')
  assert.equal(nextVersion('0.2.0', tags, []), '0.2.0')
  assert.equal(nextVersion('0.1.9', tags, ['0.1.10']), '')
  assert.equal(nextVersion('0.1.9', tags, ['v0.1.9']), '')
  assert.throws(() => nextVersion('1.0.0-rc', [], []))
  assert.throws(() => nextVersion('1.0.65534', ['v1.0.65534'], []))
})

test('full release retries preserve each completed distribution and image for the same plan only', () => {
  const windows = { name: 'packages-0.1.23-windows-2025', expired: false }
  const linux = { name: 'packages-0.1.23-ubuntu-24.04', expired: false }
  const arm = { name: 'host-0.1.23-arm64', expired: false }
  const pages = [{ artifacts: [linux, arm] }, { artifacts: [windows] }]
  for (const { name } of [windows, linux, arm]) {
    assert.equal(reusableArtifact(name, pages), true)
    assert.equal(reusableArtifact(name.replace('0.1.23', '0.1.24'), pages), false)
  }
  assert.equal(reusableArtifact('host-0.1.23-amd64', pages), false)
  assert.throws(() => reusableArtifact(windows.name, [...pages, pages[1]]), /ambiguous/)
  windows.expired = true
  assert.throws(() => reusableArtifact(windows.name, pages), /Expired/)
})

test('release builds stamp only host metadata in an isolated checkout', t => {
  const root = mkdtempSync(join(tmpdir(), 'alw-release-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'server'))
  for (const file of ['package.json', 'package-lock.json', 'server/Cargo.toml', 'Cargo.lock'])
    copyFileSync(file, join(root, file))
  const read = file => readFileSync(join(root, file), 'utf8')
  const base = JSON.parse(read('package.json')).version
  const version = nextVersion(base, ['v' + base], [])
  const before = read('Cargo.lock')
  assert.throws(() => checkVersion(root, version), /planned version/)
  stamp(root, version)
  checkVersion(root, version)
  assert.equal(JSON.parse(read('package.json')).version, version)
  const lock = JSON.parse(read('package-lock.json'))
  assert.equal(lock.version, version)
  assert.equal(lock.packages[''].version, version)
  assert.ok(read('server/Cargo.toml').includes(`version = "${version}"`))
  const entry = v => `name = "little-wars"\nversion = "${v}"`
  assert.equal(read('Cargo.lock'), before.replace(entry(base), entry(version)))
  assert.throws(() => stamp(root, base))
  for (const file of ['package.json', 'package-lock.json', 'server/Cargo.toml', 'Cargo.lock']) {
    const stamped = read(file)
    copyFileSync(file, join(root, file))
    assert.throws(() => checkVersion(root, version), /synchronize/)
    writeFileSync(join(root, file), stamped)
  }
})
