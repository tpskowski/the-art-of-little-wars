import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import {
  arches, assemble, buildAndTest, image, indexBytes, labels, publishIndex, repository, sha256, verifyIndex,
} from '../tools/container-release.mjs'
import { assertFresh, nextVersion } from '../tools/release.mjs'
import { downloads, prepare, publish } from '../tools/publish-release.mjs'

const release = { version: nextVersion('0.1.22', ['v0.1.22'], []), commit: 'a'.repeat(40) }
const results = Object.fromEntries(arches.map(arch => [arch, { platform: 'linux/' + arch, hostApi: 1 }]))
const json = obj => Buffer.from(JSON.stringify(obj))
const descriptor = (type, bytes) => ({ mediaType: 'application/vnd.oci.image.' + type,
  size: bytes.length, digest: sha256(bytes) })

function fixture() {
  const contents = Buffer.alloc(1024)
  const layer = gzipSync(contents)
  const configs = {}, manifests = {}
  for (const arch of arches) {
    configs[arch] = json({ architecture: arch, os: 'linux', config: { Labels: labels(release) },
      rootfs: { type: 'layers', diff_ids: [sha256(contents)] } })
    manifests[arch] = json({ schemaVersion: 2, mediaType: 'application/vnd.oci.image.manifest.v1+json',
      config: descriptor('config.v1+json', configs[arch]), layers: [descriptor('layer.v1.tar+gzip', layer)] })
  }
  const index = indexBytes(release, manifests, results)
  const hash = sha256(index)
  const fetch = (ref, config) => {
    if (ref === 'docker://' + image + ':' + release.version || ref === 'docker://' + image + '@' + hash) return index
    const arch = arches.find(a => ref === 'docker://' + image + '@' + sha256(manifests[a]))
    assert.ok(arch, 'Unexpected registry reference ' + ref)
    return config ? configs[arch] : manifests[arch]
  }
  return { layer, configs, manifests, index, hash, fetch }
}

test('release builds use the stamped local tree and exercise the exact exported image, including on a retry', () => {
  const { manifests, configs } = fixture()
  const calls = []
  const execute = (...args) => calls.push(args)
  const get = (cmd, ...args) => {
    if (cmd === 'docker') return json([{ Config: JSON.parse(configs.arm64).config,
      RootFS: { Layers: JSON.parse(configs.arm64).rootfs.diff_ids } }])
    return args.includes('--config') ? configs.arm64 : manifests.arm64
  }
  buildAndTest(release, 'arm64', { execute, get })
  const [build, copy, exercise] = calls
  assert.equal(build.at(-1), '.')
  assert.ok(build.includes('ALW_VERSION=0.1.23'))
  assert.ok(build.includes('ALW_BUILD_REVISION=' + release.commit))
  assert.ok(build.includes('org.opencontainers.image.revision=' + release.commit))
  assert.ok(build.includes('org.opencontainers.image.version=0.1.23'))
  assert.ok(build.includes('type=oci,dest=images/arm64.tar'))
  assert.ok(copy.includes('oci-archive:images/arm64.tar'))
  assert.ok(exercise.includes('ALW_TEST_IMAGE=alw-release:arm64'))
  calls.length = 0
  buildAndTest(release, 'arm64', { execute, get, reuse: true })
  assert.deepEqual(calls, [copy, exercise])
  const fail = () => { throw Error('build failed') }
  assert.throws(() => buildAndTest(release, 'amd64', { execute: fail, get: assert.fail }), /build failed/)
  assert.throws(() => buildAndTest({ ...release, version: '0.1.24' }, 'arm64', { execute, get }), /version/)
})

test('metadata binds both registry manifests and configs to the tested index and planner', () => {
  const { hash, manifests, fetch, index } = fixture()
  assert.throws(() => indexBytes(release, manifests, { ...results, arm64: { platform: 'linux/arm64', hostApi: 2 } }))
  const metadata = verifyIndex(release, hash, fetch)
  assert.deepEqual(metadata, {
    schemaVersion: 1, application: 'the-art-of-little-wars', version: '0.1.23', releaseTag: 'v0.1.23',
    source: { repository, commit: release.commit }, hostApi: 1,
    storage: { dataDirectory: '/data', database: 'SQLite', migrations: 'on-startup', singleWriter: true },
    image: { repository: image, digest: hash, platforms: {
      'linux/amd64': sha256(manifests.amd64), 'linux/arm64': sha256(manifests.arm64),
    } },
  })
  for (const invalid of ['', undefined, 'sha256:wrong', 'sha256:' + '1'.repeat(64)])
    assert.throws(() => verifyIndex(release, invalid, fetch))
  assert.throws(() => verifyIndex(release, hash, (ref, config) => config ? json({}) : fetch(ref)))
  assert.throws(() => verifyIndex(release, hash, ref => ref.endsWith(hash) ? json({}) : fetch(ref)))
  for (const mutate of [
    list => list.pop(), list => list.push(list[0]), list => { list[1] = list[0] },
    list => { delete list[0].digest }, list => { list[0].digest = 'bad' },
    list => { list[0].platform.architecture = 'arm64' },
    list => { list[0].size++ },
  ]) {
    const candidate = JSON.parse(index)
    mutate(candidate.manifests)
    const bytes = json(candidate)
    assert.throws(() => verifyIndex(release, sha256(bytes), (ref, config) =>
      ref.endsWith(sha256(bytes)) || ref.endsWith(release.version) ? bytes : fetch(ref, config)))
  }
})

test('a partial GHCR upload can be retried without overwriting a version or trusting a lookup failure', () => {
  const { hash } = fixture()
  let state = null, writes = 0
  const upload = () => publishIndex(release, hash, () => state, (...args) => {
    assert.ok(args.includes('--preserve-digests') && args.includes('--all'))
    assert.equal(args.at(-1), 'docker://' + image + ':0.1.23')
    writes++
    state = hash
    throw Error('lost upload response')
  })
  assert.throws(upload, /lost upload/)
  upload()
  state = sha256('other image')
  assert.throws(upload, /overwrite/)
  assert.equal(writes, 1)
  assert.throws(() => publishIndex(release, hash, () => { throw Error('denied') }, assert.fail), /denied/)
  assertFresh(release.version, ['v0.1.22'], [])
  assert.throws(() => assertFresh(release.version, ['0.1.23'], []), /Stale/)
  assert.throws(() => assertFresh(release.version, ['v0.1.24'], []), /Stale/)
  assert.throws(() => assertFresh(release.version, [], ['v0.1.22']), /Stale/)
})

test('all seven existing downloads and container.json are mandatory and checksummed', t => {
  const root = mkdtempSync(join(tmpdir(), 'alw-assets-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const expected = ['little-wars-host-0.1.23-linux-x64.zip', 'little-wars-host-0.1.23-win32-x64.zip',
    'little-wars-demo-0.1.23-linux-x64.zip', 'little-wars-demo-0.1.23-win32-x64.zip', 'little-wars-1.2.3.lwmod',
    'The-Art-of-Little-Wars-Setup-0.1.23-x64.exe', 'The-Art-of-Little-Wars-Setup-0.1.23-arm64.exe', 'container.json']
  assert.deepEqual(downloads(release.version, '1.2.3'), expected)
  const filename = name => join(root, name.endsWith('.lwmod') ? 'little-wars.lwmod' : name)
  const lines = []
  for (const name of expected) {
    const data = name === 'container.json' ? json(release) : Buffer.from(name)
    writeFileSync(filename(name), data)
    lines.push(sha256(data).slice(7) + '  ' + name)
    if (name.endsWith('.exe')) writeFileSync(filename(name) + '.sha256', lines.at(-1) + '\n')
  }
  let attempt = 0
  const stage = (extract = () => readFileSync(filename('test.lwmod'))) =>
    prepare(release.version, '1.2.3', root, join(root, String(++attempt)), extract)
  stage()
  assert.equal(readFileSync(join(root, '1/SHA256SUMS-0.1.23.txt'), 'utf8'), lines.join('\n') + '\n')
  assert.throws(() => stage(() => Buffer.from('other')), /Demo package/)
  for (const name of expected) {
    const path = filename(name), data = readFileSync(path)
    rmSync(path)
    assert.throws(() => stage(), /ENOENT/)
    writeFileSync(path, data)
  }
  writeFileSync(filename(expected[5]), 'changed installer')
  assert.throws(() => stage())
})

const releaseApi = 'repos/' + repository + '/releases'
const newDraft = () => ({ draft: true, prerelease: false, id: 123, name: 'The Art of Little Wars 0.1.23',
  target_commitish: release.commit, author: { login: 'github-actions[bot]' }, tag_name: 'v0.1.23', assets: [] })

test('create returns the draft even when the release list is stale and assets appear later', async () => {
  const draft = newDraft()
  const files = new Map([['host.zip', sha256('host')]])
  const waits = []
  let lists = 0, creates = 0, uploads = 0, reads = 0, checked = false, published = false
  const cli = (command, ...args) => {
    assert.equal(command, 'api')
    if (args.includes('--slurp')) {
      lists++
      return '[[]]'
    }
    if (args.includes('POST') && args.includes(releaseApi)) {
      creates++
      for (const field of ['tag_name=' + draft.tag_name, 'target_commitish=' + release.commit,
        'name=' + draft.name, 'draft=true', 'generate_release_notes=true']) assert.ok(args.includes(field))
      return JSON.stringify(draft)
    }
    if (args.includes('--input')) {
      uploads++
      assert.ok(args.includes('POST') && args.includes('Content-Type: application/octet-stream'))
      assert.ok(args.includes('https://uploads.github.com/' + releaseApi + '/123/assets?name=host.zip'))
      assert.ok(args.includes(join('release-files', 'host.zip')))
      return '{}'
    }
    assert.ok(args.includes(releaseApi + '/123'))
    if (args.includes('PATCH')) {
      assert.ok(checked)
      published = true
      return '{}'
    }
    if (++reads === 2) draft.assets.push({ name: 'host.zip', digest: files.get('host.zip'), state: 'uploaded' })
    return JSON.stringify(draft)
  }
  await publish(release, files, () => { checked = true }, cli, ms => waits.push(ms))
  assert.deepEqual([lists, creates, uploads, reads, published], [1, 1, 1, 2, true])
  assert.deepEqual(waits, [1000])
})

test('an invalid creation response or an incomplete inventory cannot publish a release', async () => {
  const files = new Map([['host.zip', sha256('host')]])
  let draft = null, uploads = 0, reads = 0
  const cli = (...args) => {
    if (args.includes('--slurp')) return '[[]]'
    if (args.includes('--input')) { uploads++; return '{}' }
    if (args.includes('POST')) return JSON.stringify(draft)
    assert.deepEqual(args, ['api', releaseApi + '/123'])
    reads++
    return JSON.stringify(draft)
  }
  const run = () => publish(release, files, assert.fail, cli, () => {})
  await assert.rejects(run(), /release ID/)
  draft = { ...newDraft(), id: 0 }
  await assert.rejects(run(), /release ID/)
  draft = { ...newDraft(), author: { login: 'someone-else' } }
  await assert.rejects(run(), /Unrelated/)
  assert.equal(uploads, 0)
  draft = newDraft()
  await assert.rejects(run(), /Incomplete release draft/)
  assert.deepEqual([uploads, reads], [1, 5])
})

test('draft publication resumes only matching uploads and requires a final registry read', async () => {
  const files = new Map([['container.json', sha256('metadata')], ['host.zip', sha256('host')]])
  const draft = newDraft()
  let checked = false, stable = false
  const cli = (...args) => {
    if (args.includes('--slurp')) return JSON.stringify([[], [draft]])
    if (args.includes('--input')) {
      for (const [name, digest] of files) {
        if (!args.includes(join('release-files', name))) continue
        assert.ok(!draft.assets.some(asset => asset.name === name))
        draft.assets.push({ name, digest, state: 'uploaded' })
        if (draft.assets.length === 1) throw Error('interrupted')
      }
    } else if (args.includes('PATCH')) {
      assert.ok(checked && args.includes('draft=false') && args.includes('make_latest=true'))
      stable = true
      draft.draft = false
    } else {
      assert.deepEqual(args, ['api', releaseApi + '/123'])
      return JSON.stringify(draft)
    }
  }
  const retry = verify => publish(release, files, verify, cli)
  await assert.rejects(retry(assert.fail), /interrupted/)
  await assert.rejects(retry(() => { throw Error('image disappeared') }), /disappeared/)
  assert.equal(stable, false)
  await assert.rejects(publish({ ...release, commit: 'b'.repeat(40) }, files, assert.fail, cli), /Unrelated/)
  draft.assets[0].digest = sha256('changed')
  await assert.rejects(retry(assert.fail), /draft asset/)
  draft.assets[0].digest = files.get('container.json')
  await retry(() => { checked = true })
  assert.ok(stable)
  await assert.rejects(retry(assert.fail), /published/)
})

test('Skopeo preserves the complete two-platform OCI index offline', {
  skip: spawnSync('skopeo', ['--version']).status !== 0 && 'Skopeo unavailable',
}, t => {
  const cwd = process.cwd()
  const dir = mkdtempSync(join(tmpdir(), 'alw-oci-'))
  t.after(() => { process.chdir(cwd); rmSync(dir, { recursive: true, force: true }) })
  process.chdir(dir)
  const { configs, manifests, layer, hash } = fixture()
  mkdirSync('images')
  for (const arch of arches) {
    writeFileSync('images/' + arch + '.json', json(results[arch]))
    mkdirSync(arch + '/blobs/sha256', { recursive: true })
    for (const bytes of [layer, configs[arch], manifests[arch]])
      writeFileSync(arch + '/blobs/sha256/' + sha256(bytes).slice(7), bytes)
    writeFileSync(arch + '/oci-layout', json({ imageLayoutVersion: '1.0.0' }))
    writeFileSync(arch + '/index.json', json({ schemaVersion: 2, manifests: [descriptor('manifest.v1+json', manifests[arch])] }))
    execFileSync('tar', ['-cf', 'images/' + arch + '.tar', '-C', arch, '.'])
  }
  assert.equal(assemble(release, 'layout'), hash)
  execFileSync('skopeo', ['copy', '--all', '--preserve-digests', 'oci:layout:host', 'oci:mirror:host'])
  assert.equal(sha256(execFileSync('skopeo', ['inspect', '--raw', 'oci:mirror:host'])), hash)
})
