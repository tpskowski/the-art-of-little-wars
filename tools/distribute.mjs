// A host distribution can be built from a source tree without any modules.
// The optional demo adds exactly one .lwmod beside the same binary and client.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import pkg from '../package.json' with { type: 'json' }

const demo = process.argv.includes('--demo')
const windows = process.platform === 'win32'
const binary = windows ? 'little-wars.exe' : 'little-wars'
const mode = demo ? 'demo' : 'host'
const launcher = windows ? 'Start.cmd' : 'start.sh'
const args = demo ? ' --demo little-wars.lwmod' : ''
const executable = { os: 3, attrs: 0o100755 << 16 }
const files = Object.create(null)

async function collect(path) {
  const entries = await readdir(path, { withFileTypes: true })
  for (const entry of entries) {
    const name = path + '/' + entry.name
    if (entry.isDirectory()) await collect(name)
    else if (entry.isFile()) files[name] = await readFile(name)
  }
}
await collect('client/dist')
files['LICENSE'] = await readFile('LICENSE')
files['licenses/QuickJS.txt'] = await readFile('server/QuickJS-LICENSE.txt')
for (const dependency of ['react', 'react-dom', 'scheduler', 'lucide-react']) {
  files['licenses/' + dependency + '.txt'] = await readFile('node_modules/' + dependency + '/LICENSE')
}

files[binary] = [await readFile(join(process.env.CARGO_TARGET_DIR || 'target', 'release', binary)), executable]
if (demo) files['little-wars.lwmod'] = await readFile('dist/little-wars.lwmod')
const command = windows
  ? '@echo off\r\ncd /d "%~dp0"\r\nlittle-wars.exe' + args + '\r\nif errorlevel 1 pause\r\n'
  : '#!/bin/sh\ncd "$(dirname "$0")" || exit 1\nexec ./little-wars' + args + '\n'
files[launcher] = [Buffer.from(command), executable]
files['START-HERE.txt'] = Buffer.from([
  'The Art of Little Wars',
  '',
  'Extract the entire archive. Run ' + (windows ? launcher : 'sh ' + launcher) + ' from the extracted directory.',
  'Open http://127.0.0.1:4370/ and choose an administrator display name and a password of at least 15 characters.',
  'Email is optional for administrators. Sign in with your email if supplied, or your display name otherwise.',
  demo ? 'From Home, open Little Wars and choose New force.' :
    'Choose Administration from the account menu and install a trusted .lwmod file or HTTPS link. The game is enabled immediately.',
  'Only install game code from authors you trust. It runs in the signed-in browser.',
  'Press Ctrl+C to stop the server. It prints the data directory during startup.',
  'Use Administration > Backups, or run little-wars backup create full --data-dir "PATH" with the printed data directory.',
  'Store a verified copy elsewhere. See https://github.com/tpskowski/the-art-of-little-wars/blob/main/docs/backups.md',
  'The normal host and demo use different default directories.',
].join('\n') + '\n')

await mkdir('dist', { recursive: true })
const name = `dist/little-wars-${mode}-${pkg.version}-${process.platform}-${process.arch}.zip`
const archive = zipSync(files, { mtime: new Date(2000, 0, 1), level: 6 })
await writeFile(name, archive)
console.log(name, archive.length, 'bytes')
