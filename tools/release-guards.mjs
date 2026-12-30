import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { earlierVersion } from '../sdk/history.mjs'

const stableTag = /^v?\d+\.\d+\.\d+$/

// Read committed files, even when the release script just generated replacements.
export function checkSystem(root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const tags = (...args) => git('tag', ...args).split(/\r?\n/).filter(tag => stableTag.test(tag))
  if (tags('--contains', 'HEAD').length) return false

  const manifest = ref => JSON.parse(git('show', ref + ':manifest.json'))
  const current = manifest('HEAD')
  let published = false
  for (const tag of tags()) {
    const ref = 'refs/tags/' + tag
    const previous = manifest(ref)
    if (previous.id !== current.id || previous.version !== tag.replace(/^v/, ''))
      throw Error('Unexpected system identity or version at ' + tag)

    // Additions are expected. Renames must count as deletions.
    const changed = git('diff', '--name-only', '--no-renames', '--diff-filter=MDT', ref, 'HEAD',
      '--', 'releases/**/*.lwmod', 'releases/**/*.lwmod.sha256')
    if (changed) throw Error('Retained files changed since ' + tag + ':\n' + changed)

    if (previous.version === current.version && (previous.epoch ?? 0) === (current.epoch ?? 0)) {
      published = true
    } else if (previous.version === current.version ||
      !earlierVersion(previous.version, current.version, previous.epoch, current.epoch)) {
      throw Error('Choose an unused system version newer than ' + tag + ' in epoch ' + (previous.epoch ?? 0))
    }
  }
  return !published
}

export function checkDemo(version, bytes, assets) {
  const name = 'little-wars-' + version + '.lwmod'
  const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
  for (const asset of assets) {
    if (asset.name === name && asset.digest !== digest)
      throw Error(name + ' differs from a published download or lacks a digest. Verify the build and bump the game version for package changes.')
  }
}

if (import.meta.main) {
  if (process.argv[2] === 'system') {
    console.log(checkSystem('.') ? 'publish' : 'skip')
  } else if (process.argv[2] === 'demo') {
    const { version } = JSON.parse(readFileSync('modules/little-wars/manifest.json', 'utf8'))
    const output = execFileSync('gh', ['api', '--paginate', 'repos/{owner}/{repo}/releases?per_page=100',
      '--jq', '.[] | select(.draft == false) | .assets[] | select(.name | endswith(".lwmod")) | {name, digest} | @json'],
      { encoding: 'utf8' })
    checkDemo(version, readFileSync('dist/little-wars.lwmod'),
      output.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)))
  } else throw Error('Expected system or demo')
}
