// A host distribution can be built from a source tree without any modules.
// The optional demo adds exactly one .lwmod beside the same binary and client.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { zipSync } from 'fflate'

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
  'Open http://127.0.0.1:4370/ and choose the first administrator username and password.',
  demo ? 'Open My library and choose New force, then Balanced.' :
    'Open Administration and install a trusted .lwmod archive. Choose Make default.',
  'Only install game code from authors you trust. It runs in the signed-in browser.',
  'Press Ctrl+C to stop the server. It prints the data directory during startup.',
  'Back up that entire directory with the server stopped. Use LW_DATA_DIR to choose another location.',
  'The normal host and demo use different default directories.',
].join('\n') + '\n')

await mkdir('dist', { recursive: true })
const name = 'dist/little-wars-' + mode + '-' + process.platform + '-' + process.arch + '.zip'
const archive = zipSync(files, { mtime: new Date(2000, 0, 1), level: 6 })
await writeFile(name, archive)
console.log(name, archive.length, 'bytes')
