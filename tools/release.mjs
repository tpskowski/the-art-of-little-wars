import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const compare = new Intl.Collator('en', { numeric: true }).compare

export function nextVersion(base, tags, containingHead) {
  if (!stable.test(base)) throw Error('Expected a stable package version')
  const versions = refs => refs.map(tag => tag.replace(/^v/, '')).filter(v => stable.test(v))
  // An older run must never ship stale code as a newer update.
  if (versions(containingHead).length) return ''
  const latest = versions(tags).sort(compare).at(-1)
  const version = !latest || compare(base, latest) > 0 ? base
    : latest.replace(/\d+$/, patch => String(Number(patch) + 1))
  if (version.split('.').some(n => Number(n) > 65534))
    throw Error('Version exceeds Windows assembly limits')
  return version
}

export function assertFresh(version, tags, containingHead) {
  if (!stable.test(version) || containingHead.some(tag => stable.test(tag.replace(/^v/, ''))) ||
      tags.map(tag => tag.replace(/^v/, '')).some(v => stable.test(v) && compare(v, version) >= 0))
    throw Error('Stale release plan. Re-run all jobs to check the current stable tags.')
}

// Look up artifacts of this run only. A complete rerun may have a different
// plan, and recompiling even the same revision can change installer bytes.
export function reusableArtifact(name, pages) {
  const matches = pages.flatMap(page => page.artifacts).filter(item => item.name === name)
  if (!matches.length) return false
  if (matches.length !== 1 || matches[0].expired !== false)
    throw Error('Expired or ambiguous release artifact: ' + name)
  return true
}

function reuse() {
  const { ARCHIVE, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_OUTPUT } = process.env
  if (!ARCHIVE || !GITHUB_REPOSITORY || !GITHUB_RUN_ID) throw Error('Missing workflow identity')
  const path = 'repos/' + GITHUB_REPOSITORY + '/actions/runs/' + GITHUB_RUN_ID + '/artifacts'
  const pages = JSON.parse(execFileSync('gh', ['api', '--paginate', '--slurp', path], { encoding: 'utf8' }))
  const found = reusableArtifact(ARCHIVE, pages)
  appendFileSync(GITHUB_OUTPUT, 'reuse=' + found + '\n')
  if (found) console.log('Preserving tested artifact ' + ARCHIVE)
}

function hostFiles(root) {
  const read = file => readFileSync(join(root, file), 'utf8')
  const pkg = JSON.parse(read('package.json'))
  const lock = JSON.parse(read('package-lock.json'))
  const cargo = read('server/Cargo.toml')
  const cargoLock = read('Cargo.lock')
  const host = /(^name = "little-wars"\r?\nversion = )"([^"]+)"/m
  const base = pkg.version
  if (!stable.test(base) ||
      [lock.version, lock.packages[''].version, cargo.match(/^version = "([^"]+)"/m)?.[1],
        cargoLock.match(host)?.[2]].some(v => v !== base))
    throw Error('Check the release version and synchronize npm and Cargo metadata and lockfiles')
  return { base, pkg, lock, cargo, cargoLock, host }
}

export function checkVersion(root, version) {
  if (hostFiles(root).base !== version) throw Error('Build inputs do not match the planned version')
}

export function stamp(root, version) {
  const { base, pkg, lock, cargo, cargoLock, host } = hostFiles(root)
  if (!stable.test(version) || compare(version, base) < 0)
    throw Error('Expected a stable release version at least as high as the checked-in version')
  pkg.version = lock.version = lock.packages[''].version = version
  const write = (file, text) => writeFileSync(join(root, file), text)
  write('package.json', JSON.stringify(pkg, null, 2) + '\n')
  write('package-lock.json', JSON.stringify(lock, null, 2) + '\n')
  write('server/Cargo.toml', cargo.replace(`version = "${base}"`, `version = "${version}"`))
  write('Cargo.lock', cargoLock.replace(host, (_, prefix) => prefix + JSON.stringify(version)))
}

if (import.meta.main) {
  const tags = (...args) => execFileSync('git', ['tag', ...args], { encoding: 'utf8' }).split(/\r?\n/)
  if (process.argv[2] === '--reuse') reuse()
  else if (process.argv[2] === '--check') checkVersion('.', process.argv[3])
  else if (process.argv[2] === '--fresh') assertFresh(process.argv[3], tags(), tags('--contains', 'HEAD'))
  else if (process.argv[2]) stamp('.', process.argv[2])
  else {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
    console.log(nextVersion(pkg.version, tags(), tags('--contains', 'HEAD')))
  }
}
