import { readFile, readdir, lstat } from 'node:fs/promises'
import { join, resolve, matchesGlob } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { checkManifest, checksum, inspectArchive } from './archive.mjs'
import { migrationFixtures, earlierVersion, supportedSources } from './migrations.mjs'

const usage = 'npm run module:check -- <module-directory>'
const commands = ['typecheck', 'test', 'build', 'test:package', 'test:host', 'check', 'release']

// Check common root-level rules without loading Git configuration or running repository scripts.
function ignored(source, file) {
  let result = false
  for (const line of source.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue
    const pattern = line.replace(/^!/, '').replace(/\/$/, '')
    const rooted = pattern.includes('/')
    const parts = file.split('/')
    const count = parts.length - Number(line.endsWith('/'))
    for (let i = 0; i < count; i++) {
      const path = rooted ? parts.slice(0, i + 1).join('/') : parts[i]
      if (matchesGlob(path, pattern.replace(/^\//, ''))) result = !line.startsWith('!')
    }
  }
  return result
}

async function audit(root) {
  const entries = await readdir(root)
  const has = file => entries.includes(file)
  const read = file => readFile(join(root, file), 'utf8')
  const json = async file => {
    try { return JSON.parse(await read(file)) }
    catch (error) { throw Error(file + ' — ' + error.message) }
  }
  let errors = 0, warnings = 0, verified = 0
  function fail(message) { errors++; console.log('ERROR ' + message) }
  function warn(message) { warnings++; console.log('WARNING ' + message) }
  const suggest = message => console.log('TIP ' + message)
  const planning = !has('manifest.json') && !has('package.json') && !has('releases') && has('PLAN.md')
  console.log('ALW Module Standard 1.13 · ' + (planning ? 'planning' : 'implementation') + ' · ' + root)
  for (const file of ['AGENTS.md', 'PLAN.md', 'README.md', 'CHANGELOG.md']) {
    if (!has(file) || !(await read(file)).trim()) warn('Add ' + file)
  }
  if (!has('VERIFICATION.md') && !(has('docs') && (await readdir(join(root, 'docs'))).includes('VERIFICATION.md'))) {
    suggest('Record results in VERIFICATION.md')
  }
  if (has('AGENTS.md') && /[a-z]:[\\/]/i.test(await read('AGENTS.md'))) suggest('Use portable paths in AGENTS.md')
  if (has('README.md') && /\b(?:Make default|Stop new lists)\b/i.test(await read('README.md')))
    suggest('Refresh the installation guide. New releases are enabled immediately and Update checks the saved source.')
  const rules = has('.gitignore') ? await read('.gitignore') : ''
  for (const dir of ['dist', 'build', 'node_modules', '.work']) {
    if (!ignored(rules, dir + '/out')) warn('Ignore ' + dir + '/ in .gitignore')
  }
  if (!has('.gitattributes') || !/^\*\.lwmod\s+(?:binary|-text)\b/m.test(await read('.gitattributes')))
    warn('Mark *.lwmod binary in .gitattributes')
  if (!has('.gitattributes') || !/^tests\/migrations\/\*\.json\s+linguist-generated=true\s*$/m.test(await read('.gitattributes')))
    suggest('Mark tests/migrations/*.json linguist-generated=true in .gitattributes')
  if (!planning) {
    const manifest = await json('manifest.json')
    checkManifest(manifest)
    const { id, version } = manifest
    const pkg = await json('package.json')
    if (pkg.version !== version) fail('Synchronize package.json with manifest version ' + version)
    if (!has('package-lock.json')) warn('Add package-lock.json for npm ci')
    else {
      const lock = await json('package-lock.json')
      if (lock.version !== version || lock.packages?.['']?.version !== version) fail('Refresh package-lock.json for ' + version)
    }
    for (const command of commands) {
      if (typeof pkg.scripts?.[command] !== 'string' || !pkg.scripts[command].trim()) warn('Add npm script ' + command)
    }
    const name = id + '.lwmod'
    const versions = has('releases') ? await readdir(join(root, 'releases'), { withFileTypes: true }) : []
    const supported = await supportedSources(root, versions, manifest)
    const fixtures = await migrationFixtures(root, versions, version)
    const retained = versions.some(v => v.isDirectory() && v.name === version)
    const notes = new Set(manifest.history?.map(item => item.version))
    const requireNotes = retained ? warn : fail
    if (!notes.has(version)) requireNotes('Add version history for ' + version)
    if (!manifest.capabilities?.includes('auto-migrate')) {
      const report = retained ? warn : fail
      report('Standard 1.13 requires auto-migrate for new releases. Keep published archives unchanged.')
    }
    if (!retained) warn('No retained release for ' + version + '. Run npm run release when ready.')
    else if (has('README.md') && !(await read('README.md')).includes('releases/' + version + '/' + name + '.sha256'))
      suggest('Link the current archive and checksum in README.md')
    for (const entry of versions) {
      if (!entry.isDirectory()) {
        if (/\.lwmod(\.sha256)?$/.test(entry.name)) fail('Move ' + entry.name + ' under releases/<version>/')
        continue
      }
      const file = 'releases/' + entry.name + '/' + name
      try {
        for (const path of [file, file + '.sha256']) {
          if (ignored(rules, path)) warn('Root .gitignore appears to exclude ' + path)
          const info = await lstat(join(root, path))
          if (!info.isFile() || info.size > 24 * 1024 ** 2) throw Error('Invalid release file ' + path)
        }
        const bytes = await readFile(join(root, file))
        const sum = await read(file + '.sha256')
        if (sum.replace(/\r\n$/, '\n') !== checksum(bytes, name)) throw Error('SHA-256 sidecar mismatch')
        const packed = inspectArchive(bytes, id, entry.name, warn, entry.name === version ? suggest : undefined)
        if (manifest.capabilities?.includes('auto-migrate') && supported(packed) &&
            earlierVersion(packed.version, version, packed.epoch, manifest.epoch)) {
          if (!notes.has(entry.name)) requireNotes('Add version history for ' + entry.name)
          else if ((manifest.history.find(item => item.version === entry.name).epoch ?? 0) !== (packed.epoch ?? 0))
            requireNotes('Incorrect history epoch for ' + entry.name)
          await fixtures(entry.name)
        }
        if (entry.name === version && !isDeepStrictEqual(packed, manifest))
          throw Error('Root manifest differs from the retained version. Review changes and bump the version.')
        verified++
      } catch (error) { fail(file + ' — ' + error.message) }
    }
  }
  console.log(verified + ' verified archive' + (verified === 1 ? '' : 's') + ', ' + errors + ' errors, ' + warnings + ' warnings')
  if (errors) process.exitCode = 1
}

const args = process.argv.slice(2)
if (args.length !== 1 || !args[0] || args[0].startsWith('-')) {
  console.log(usage)
  if (args[0] !== '--help') process.exitCode = 2
} else {
  audit(resolve(args[0])).catch(error => {
    console.error('ERROR ' + error.message)
    process.exitCode = 1
  })
}
