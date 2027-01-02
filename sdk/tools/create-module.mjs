import { parseArgs } from 'node:util'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, relative, resolve, sep, isAbsolute } from 'node:path'
import schema from '../manifest.schema.json' with { type: 'json' }

const usage = 'npm run module:create -- --id <id> --title "<title>" --destination <new-folder> (--plan-only | --starter)'
const host = resolve(import.meta.dirname, '../..')
const templates = join(host, 'sdk/templates/module')
const json = data => JSON.stringify(data, null, 2) + '\n'

async function create() {
  const { values: args } = parseArgs({ options: {
    id: { type: 'string' }, title: { type: 'string' }, destination: { type: 'string' },
    'plan-only': { type: 'boolean' }, starter: { type: 'boolean' }, help: { type: 'boolean' },
  } })
  if (args.help) return console.log(usage)
  const { id, title, destination, starter } = args
  if (!id || !title || !destination?.trim() || !!starter === !!args['plan-only']) throw Error(usage)
  if (id.length > schema.properties.id.maxLength || !new RegExp(schema.properties.id.pattern).test(id) ||
      /^(con|prn|aux|nul|com\d|lpt\d)$/.test(id)) throw Error('Invalid module ID. Use a portable lowercase slug.')
  if (!title.trim() || title !== title.trim() || Buffer.byteLength(title) > 96 || /[\p{Cc}\u2028\u2029]/u.test(title))
    throw Error('Use a nonempty title of at most 96 UTF-8 bytes without control characters or surrounding spaces.')
  const root = resolve(destination)
  if (root.startsWith(templates + sep)) throw Error('Choose a destination outside the template directory.')
  const path = relative(root, host)
  if (isAbsolute(path)) throw Error('Use the same drive as the host for portable relative paths.')
  const sdk = path.split(sep).join('/') + '/sdk'
  const data = { id, title, sdk, stage: starter ? 'Editable starter. No game rules or published release yet.' : 'Planning only. No installable release yet.' }
  // An exclusive directory creation also rejects existing empty folders and symlinks.
  await mkdir(root)
  async function copy(source, dir) {
    for (const entry of await readdir(source, { withFileTypes: true })) {
      const file = join(source, entry.name)
      const target = join(dir, entry.name)
      if (entry.isDirectory()) {
        await mkdir(target)
        await copy(file, target)
      } else {
        const contents = await readFile(file, 'utf8')
        await writeFile(target, contents.replace(/{{(id|title|stage|sdk)}}/g, (_, key) => data[key]), { flag: 'wx' })
      }
    }
  }
  await copy(join(templates, 'common'), root)
  if (starter) {
    await copy(join(templates, 'starter'), root)
    await mkdir(join(root, 'src/assets/library/subsystems'), { recursive: true })
    const write = (name, value) => writeFile(join(root, name), json(value), { flag: 'wx' })
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    const { name, version, engines } = pkg
    await mkdir(join(root, 'tests/migrations'), { recursive: true })
    await write('tests/migration-fixtures.json', [{ fixture: 'guard.json', versions: [version] }])
    await write('tests/migrations/guard.json', [{
      document: { name: 'Guard' }, expected: { name: 'Guard' }, status: 'valid', changes: [],
    }])
    await write('package-lock.json', { name, version, lockfileVersion: 3, requires: true, packages: { '': { name, version, engines } } })
    await write('manifest.json', {
      id, title, version, hostApi: 1, documentSchema: 1,
      rules: 'rules.mjs', ui: 'ui.mjs', catalog: 'catalog.json', styles: 'style.css',
      labels: { singular: 'force', plural: 'forces', count: 'units' },
      capabilities: ['auto-migrate', 'print'],
      history: [{ version, notes: 'Initial release.' }],
    })
    await write('tsconfig.json', { compilerOptions: {
      allowJs: true, checkJs: true, strict: true, noEmit: true, target: 'ES2022', module: 'NodeNext',
      types: [], paths: { 'alw-sdk': [sdk + '/index.ts'] },
    }, include: ['src/*.mjs'] })
    await write('alw.json', { sdk, firstSupportedVersion: version })
  }
  console.log('Created ' + root + (starter ? ' — run npm ci and npm run check there.' : ' — complete PLAN.md before implementation.'))
  console.log('Editor theme guide from this project: ' + sdk + '/README.md#editor-theme')
}

create().catch(error => {
  console.error(error.code === 'EEXIST' ? 'Destination already exists. Choose a new directory.' : error.message)
  process.exitCode = 1
})
