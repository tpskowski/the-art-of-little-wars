// The native builders export the same OCI archives they exercise. The writer
// joins their manifests without rebuilding, recompressing or running either one.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkVersion } from './release.mjs'

export const repository = 'tpskowski/the-art-of-little-wars'
export const image = 'ghcr.io/' + repository
export const arches = ['amd64', 'arm64']
const indexType = 'application/vnd.oci.image.index.v1+json'
const manifestType = 'application/vnd.oci.image.manifest.v1+json'
const configType = 'application/vnd.oci.image.config.v1+json'
const apiKey = 'io.github.tpskowski.alw.host-api'
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' })
const read = (cmd, ...args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 << 20 })
const inspect = (ref, config = false) => read('skopeo', 'inspect', '--raw', ...(config ? ['--config'] : []), ref)
export const sha256 = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex')

function digest(value) {
  assert.match(value, /^sha256:[0-9a-f]{64}$/, 'Invalid SHA-256 digest')
  return value
}

export function labels({ version, commit }) {
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
  assert.match(commit, /^[0-9a-f]{40}$/)
  return {
    'org.opencontainers.image.source': 'https://github.com/' + repository,
    'org.opencontainers.image.version': version,
    'org.opencontainers.image.revision': commit,
  }
}

function checked(bytes, descriptor, type) {
  assert.equal(descriptor.mediaType, type)
  assert.equal(bytes.length, descriptor.size)
  assert.equal(sha256(bytes), digest(descriptor.digest))
  return JSON.parse(bytes)
}

function checkPlatform(release, arch, manifest, configBytes) {
  assert.ok(arches.includes(arch))
  assert.equal(manifest.schemaVersion, 2)
  assert.equal(manifest.mediaType, manifestType)
  assert.ok(manifest.layers.length > 0)
  for (const layer of manifest.layers) digest(layer.digest)
  const config = checked(configBytes, manifest.config, configType)
  assert.equal(config.os, 'linux')
  assert.equal(config.architecture, arch)
  for (const [key, value] of Object.entries(labels(release)))
    assert.equal(config.config.Labels[key], value, key)
  return config
}

export function buildAndTest(release, arch, { reuse = false, execute = run, get = read } = {}) {
  assert.ok(arches.includes(arch))
  const platform = 'linux/' + arch
  const file = 'images/' + arch + '.tar'
  const local = 'alw-release:' + arch
  const args = Object.entries(labels(release)).flatMap(([k, v]) => ['--label', k + '=' + v])
  if (!reuse) execute('docker', 'buildx', 'build', '--platform', platform, '--provenance=false', '--sbom=false',
    '--build-arg', 'ALW_VERSION=' + release.version, '--build-arg', 'ALW_BUILD_REVISION=' + release.commit,
    ...args, '--output', 'type=oci,dest=' + file, '.')
  const source = 'oci-archive:' + file
  const manifest = JSON.parse(get('skopeo', 'inspect', '--raw', source))
  const config = checkPlatform(release, arch, manifest, get('skopeo', 'inspect', '--raw', '--config', source))
  execute('skopeo', 'copy', source, 'docker-daemon:' + local)
  const [loaded] = JSON.parse(get('docker', 'image', 'inspect', local))
  assert.deepEqual(loaded.RootFS.Layers, config.rootfs.diff_ids)
  for (const [k, v] of Object.entries(labels(release))) assert.equal(loaded.Config.Labels[k], v)
  execute('env', 'ALW_TEST_IMAGE=' + local, 'ALW_TEST_PLATFORMS=' + platform,
    'ALW_BUILD_REVISION=' + release.commit,
    'ALW_TEST_RESULT=images/' + arch + '.json', 'npm', 'run', 'test:docker')
}

export function indexBytes(release, manifests, results) {
  const api = results.amd64.hostApi
  assert.ok(Number.isSafeInteger(api) && api > 0, 'Invalid host API')
  const entries = arches.map(architecture => {
    assert.deepEqual(results[architecture], { platform: 'linux/' + architecture, hostApi: api })
    const bytes = manifests[architecture]
    assert.ok(bytes, 'Missing linux/' + architecture)
    return { mediaType: manifestType, size: bytes.length, digest: sha256(bytes), platform: { os: 'linux', architecture } }
  })
  const annotations = { ...labels(release), [apiKey]: String(api) }
  return Buffer.from(JSON.stringify({ schemaVersion: 2, mediaType: indexType, manifests: entries, annotations }))
}

// Skopeo selects the tag from index.json. Its descriptor points at the exact
// index blob to upload, which in turn references both native manifests.
export function assemble(release, dir) {
  const manifests = {}
  const results = {}
  for (const arch of arches) {
    results[arch] = JSON.parse(readFileSync('images/' + arch + '.json'))
    const ref = 'oci:' + dir + ':' + arch
    run('skopeo', 'copy', '--preserve-digests', 'oci-archive:images/' + arch + '.tar', ref)
    manifests[arch] = inspect(ref)
    checkPlatform(release, arch, JSON.parse(manifests[arch]), inspect(ref, true))
  }
  const bytes = indexBytes(release, manifests, results)
  const hash = sha256(bytes)
  writeFileSync(join(dir, 'blobs/sha256', hash.slice(7)), bytes)
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ schemaVersion: 2, manifests: [{
    mediaType: indexType, size: bytes.length, digest: hash, annotations: { 'org.opencontainers.image.ref.name': 'host' },
  }] }))
  return hash
}

const remote = 'docker://' + image
function existing(tag) {
  try {
    return sha256(inspect(tag))
  } catch (err) {
    // Never interpret a denied request, transport failure or generic 404 as permission to replace a tag.
    if (/\b(manifest unknown|name unknown)\b/i.test(String(err.stderr))) return null
    throw err
  }
}

export function publishIndex(release, expected, lookup = existing, execute = run) {
  digest(expected)
  const tag = remote + ':' + release.version
  const current = lookup(tag)
  if (current === null) {
    execute('skopeo', 'copy', '--all', '--preserve-digests', 'oci:layout:host', tag)
  } else {
    assert.equal(current, expected, 'Refusing to overwrite an existing GHCR version')
  }
}

export function verifyIndex(release, expected, fetch = inspect) {
  const bytes = fetch(remote + ':' + release.version)
  assert.equal(sha256(bytes), digest(expected), 'Version tag does not resolve to the tested index')
  assert.equal(sha256(fetch(remote + '@' + expected)), expected, 'Index unavailable by digest')
  const index = JSON.parse(bytes)
  assert.equal(index.schemaVersion, 2)
  assert.equal(index.mediaType, indexType)
  const hostApi = Number(index.annotations[apiKey])
  assert.ok(Number.isSafeInteger(hostApi) && hostApi > 0, 'Invalid host API')
  assert.deepEqual(index.annotations, { ...labels(release), [apiKey]: String(hostApi) })
  assert.equal(index.manifests.length, arches.length)
  const platforms = {}
  for (const arch of arches) {
    const entry = index.manifests.find(m => m.platform?.os === 'linux' && m.platform.architecture === arch)
    assert.ok(entry, 'Missing linux/' + arch)
    const ref = remote + '@' + digest(entry.digest)
    const manifest = checked(fetch(ref), entry, manifestType)
    checkPlatform(release, arch, manifest, fetch(ref, true))
    platforms['linux/' + arch] = entry.digest
  }
  return {
    schemaVersion: 1, application: 'the-art-of-little-wars', version: release.version,
    releaseTag: 'v' + release.version, source: { repository, commit: release.commit },
    image: { repository: image, digest: expected, platforms },
    hostApi,
    storage: { dataDirectory: '/data', database: 'SQLite', migrations: 'on-startup', singleWriter: true },
  }
}

if (import.meta.main) {
  const { VERSION: version, GITHUB_SHA: commit, GITHUB_REPOSITORY, GITHUB_OUTPUT, INDEX_DIGEST } = process.env
  const release = { version, commit }
  assert.equal(GITHUB_REPOSITORY, repository)
  assert.equal(read('git', 'rev-parse', 'HEAD').toString().trim(), commit)
  labels(release)
  switch (process.argv[2]) {
    case 'build':
      checkVersion('.', version)
      mkdirSync('images', { recursive: true })
      buildAndTest(release, process.argv[3], { reuse: process.argv[4] === 'true' })
      break
    case 'push': {
      const hash = assemble(release, 'layout')
      publishIndex(release, hash)
      verifyIndex(release, hash)
      appendFileSync(GITHUB_OUTPUT, 'digest=' + hash + '\n')
      break
    }
    case 'metadata':
      writeFileSync('dist/container.json', JSON.stringify(verifyIndex(release, INDEX_DIGEST), null, 2) + '\n')
      break
    case 'verify':
      assert.deepEqual(verifyIndex(release, INDEX_DIGEST), JSON.parse(readFileSync('dist/container.json')))
      break
    default: throw Error('Expected build, push, metadata or verify')
  }
}
