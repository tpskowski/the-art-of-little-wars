// All GitHub writes happen in the final job. An interrupted upload leaves a
// draft whose identity and existing assets must match before we can resume.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { repository, sha256 } from './container-release.mjs'

const output = 'release-files'
const checksumName = version => 'SHA256SUMS-' + version + '.txt'
export function downloads(version, demo) {
  return [
    ...['host', 'demo'].flatMap(kind => ['linux', 'win32'].map(os => `little-wars-${kind}-${version}-${os}-x64.zip`)),
    `little-wars-${demo}.lwmod`,
    ...['x64', 'arm64'].map(arch => `The-Art-of-Little-Wars-Setup-${version}-${arch}.exe`),
    'container.json',
  ]
}

export function prepare(version, demo, input, dest, extract = zip =>
  execFileSync('unzip', ['-p', zip, 'little-wars.lwmod'], { maxBuffer: 24 << 20 })) {
  const archive = readFileSync(join(input, 'little-wars.lwmod'))
  mkdirSync(dest)
  const lines = []
  for (const name of downloads(version, demo)) {
    const path = join(input, name.endsWith('.lwmod') ? 'little-wars.lwmod' : name)
    const data = readFileSync(path)
    assert.ok(data.length, 'Empty download: ' + name)
    const line = sha256(data).slice(7) + '  ' + name
    if (name.startsWith('little-wars-demo-')) assert.ok(extract(path).equals(archive), 'Demo package mismatch')
    if (name.endsWith('.exe')) assert.equal(readFileSync(path + '.sha256', 'utf8').trim(), line)
    if (name === 'container.json') assert.equal(JSON.parse(data).version, version)
    copyFileSync(path, join(dest, name))
    lines.push(line)
  }
  writeFileSync(join(dest, checksumName(version)), lines.join('\n') + '\n')
}

export function missingAssets(draft, { version, commit }, files) {
  assert.ok(Number.isSafeInteger(draft?.id) && draft.id > 0 && Array.isArray(draft.assets),
    'Expected a GitHub release ID and asset inventory')
  assert.ok(draft.draft === true && draft.prerelease === false && draft.author?.login === 'github-actions[bot]' &&
    draft.target_commitish === commit && draft.tag_name === 'v' + version &&
    draft.name === 'The Art of Little Wars ' + version, 'Unrelated or published release. Refusing to modify it.')
  const missing = new Map(files)
  for (const asset of draft.assets) {
    assert.ok(asset.state === 'uploaded' && missing.has(asset.name) && missing.get(asset.name) === asset.digest,
      'Unexpected or incomplete draft asset: ' + asset.name)
    missing.delete(asset.name)
  }
  return [...missing.keys()]
}

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 32 << 20 })
export async function publish(release, files, verify, cli = gh, wait = delay) {
  const tag = 'v' + release.version
  const api = 'repos/' + repository + '/releases'
  function find() {
    const pages = JSON.parse(cli('api', '--paginate', '--slurp', api + '?per_page=100'))
    const matches = pages.flat().filter(r => r.tag_name === tag)
    assert.ok(matches.length <= 1, 'Ambiguous release tag')
    return matches[0]
  }
  // The release list can lag creation. Use the POST response directly and
  // keep every upload and subsequent read bound to that release ID.
  const draft = find() ?? JSON.parse(cli('api', '--method', 'POST', api,
    '-f', 'tag_name=' + tag, '-f', 'target_commitish=' + release.commit,
    '-f', 'name=The Art of Little Wars ' + release.version,
    '-F', 'draft=true', '-F', 'generate_release_notes=true'))
  const missing = missingAssets(draft, release, files)
  const path = api + '/' + draft.id
  for (const name of missing) {
    cli('api', '--method', 'POST', 'https://uploads.github.com/' + path + '/assets?name=' + encodeURIComponent(name),
      '-H', 'Content-Type: application/octet-stream', '--input', join(output, name))
  }
  // A completed upload may take time to appear. Retry reads only, never
  // replay writes or relax checks on assets already visible in the draft.
  let pending
  for (const ms of [0, 1000, 2000, 4000, 8000]) {
    if (ms) await wait(ms)
    const uploaded = JSON.parse(cli('api', path))
    assert.equal(uploaded?.id, draft.id, 'Release ID changed')
    pending = missingAssets(uploaded, release, files)
    if (!pending.length) break
  }
  assert.deepEqual(pending, [], 'Incomplete release draft')
  await verify()
  cli('api', '--method', 'PATCH', path, '-F', 'draft=false', '-f', 'make_latest=true')
}

if (import.meta.main) {
  const { VERSION: version, DEMO: demo, GITHUB_SHA: commit } = process.env
  assert.equal(process.env.GITHUB_REPOSITORY, repository)
  assert.match(version, /^\d+\.\d+\.\d+$/)
  assert.equal(JSON.parse(readFileSync('modules/little-wars/manifest.json')).version, demo)
  if (process.argv[2] === 'prepare') {
    prepare(version, demo, 'dist', output)
  } else if (process.argv[2] === 'publish') {
    const names = [...downloads(version, demo), checksumName(version)]
    assert.deepEqual(readdirSync(output).sort(), names.sort())
    const files = new Map(names.map(name => [name, sha256(readFileSync(join(output, name)))]))
    assert.equal(files.get('container.json'), sha256(readFileSync('dist/container.json')))
    execFileSync('sha256sum', ['--check', checksumName(version)], { cwd: output, stdio: 'inherit' })
    await publish({ version, commit }, files, () => {
      execFileSync(process.execPath, ['tools/container-release.mjs', 'verify'], { stdio: 'inherit' })
    })
  } else throw Error('Expected prepare or publish')
}
