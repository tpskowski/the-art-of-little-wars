// Build native MSVC servers and a shared .NET Framework tray without changing the portable ZIPs.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import pkg from '../package.json' with { type: 'json' }

const { values: options } = parseArgs({ options: { arch: { type: 'string' }, test: { type: 'boolean' } } })
if (process.platform !== 'win32') throw Error('Build the Windows installers on a Windows machine.')
const targets = {
  x64: { triple: 'x86_64-pc-windows-msvc', machine: 0x8664 },
  arm64: { triple: 'aarch64-pc-windows-msvc', machine: 0xaa64 },
}
const arches = options.arch ? [options.arch] : Object.keys(targets)
if (arches.some(arch => !Object.hasOwn(targets, arch))) throw Error('Choose --arch x64 or --arch arm64.')
const env = process.env
const csc = join(env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const iscc = env.ISCC || [env.LOCALAPPDATA + '\\Programs', env['ProgramFiles(x86)'], env.ProgramFiles]
  .filter(Boolean).flatMap(dir => ['Inno Setup 6', 'Inno Setup 7'].map(name => join(dir, name, 'ISCC.exe')))
  .find(path => existsSync(path)) || 'ISCC.exe'
const version = pkg.version
const cargo = await readFile('server/Cargo.toml', 'utf8')
if (!/^\d+\.\d+\.\d+$/.test(version) || cargo.match(/^version = "([^"]+)"/m)?.[1] !== version)
  throw Error('Use the same stable major.minor.patch version in package.json and server/Cargo.toml.')

function run(command, args, environment = env) {
  execFileSync(command, args, { env: environment, windowsHide: true, stdio: 'inherit' })
}

await mkdir('.work', { recursive: true })
const stage = await mkdtemp(resolve('.work/windows-'))
const local = name => join(stage, name)
const compile = (...args) => run(csc, ['/nologo', '/codepage:65001', '/optimize+', '/platform:anycpu',
  ...args.map(arg => arg.endsWith('.cs') ? resolve(arg) : arg)])
const common = ['windows/Server.cs', 'windows/Updates.cs', '/r:System.Net.Http.dll', '/r:System.Runtime.Serialization.dll',
  '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll']

async function prepare() {
  await cp('client/dist', local('client/dist'), { recursive: true })
  await copyFile('LICENSE', local('LICENSE'))
  await mkdir(local('licenses'))
  await copyFile('server/QuickJS-LICENSE.txt', local('licenses/QuickJS.txt'))
  for (const name of ['react', 'react-dom', 'scheduler', 'lucide-react'])
    await copyFile('node_modules/' + name + '/LICENSE', local('licenses/' + name + '.txt'))
  await copyFile('windows/LittleWarsTray.exe.config', local('LittleWarsTray.exe.config'))
  await writeFile(local('Version.cs'), '[assembly:System.Reflection.AssemblyVersion("' + version + '.0")]\n')
  compile('/out:' + local('Icon.exe'), '/lib:' + join(dirname(csc), 'WPF'),
    '/r:System.Xaml.dll', '/r:WindowsBase.dll', '/r:PresentationCore.dll', 'windows/Icon.cs')
  run(local('Icon.exe'), [local('standard.ico'), local('client/dist/soldier.svg')])
  compile('/target:winexe', '/out:' + local('LittleWarsTray.exe'), '/win32icon:' + local('standard.ico'),
    ...common, local('Version.cs'), 'windows/Tray.cs')
  if (options.test) {
    await copyFile('windows/LittleWarsTray.exe.config', local('Smoke.exe.config'))
    compile('/out:' + local('Smoke.exe'), '/main:Smoke', '/win32icon:' + local('standard.ico'),
      ...common, local('Version.cs'), 'windows/Tray.cs', 'windows/Smoke.cs')
  }
}

async function build(arch) {
  const { triple, machine } = targets[arch]
  const flags = 'CARGO_TARGET_' + triple.toUpperCase().replaceAll('-', '_') + '_RUSTFLAGS'
  const server = join(env.CARGO_TARGET_DIR || 'target', triple, 'release/little-wars.exe')
  if (!options.test) {
    run(process.execPath, ['tools/cargo.mjs', 'build', '--locked', '--release', '--target', triple], {
      ...env, [flags]: env[flags] || '-Ctarget-feature=+crt-static',
    })
  }
  const bytes = await readFile(server)
  if (bytes.readUInt16LE(bytes.readUInt32LE(60) + 4) !== machine) throw Error('Unexpected server architecture for ' + arch)
  if (options.test) {
    console.log('Testing ' + arch)
    const test = local(arch)
    await mkdir(test)
    for (const file of ['Smoke.exe', 'Smoke.exe.config', 'client'])
      await cp(local(file), join(test, file), { recursive: true })
    await copyFile(server, join(test, 'little-wars.exe'))
    run(join(test, 'Smoke.exe'), [])
    return
  }
  await copyFile(server, local('little-wars.exe'))
  const name = 'The-Art-of-Little-Wars-Setup-' + version + '-' + arch
  await mkdir('dist', { recursive: true })
  run(iscc, ['/Qp', '/O' + resolve('dist'), '/DStage=' + stage, '/DArch=' + arch,
    '/DAppVersion=' + version, '/DOutputName=' + name, resolve('windows/Setup.iss')])
  const out = 'dist/' + name + '.exe'
  const hash = createHash('sha256').update(await readFile(out)).digest('hex')
  await writeFile(out + '.sha256', hash + '  ' + name + '.exe\n')
  console.log(out, hash)
}

try {
  await prepare()
  for (const arch of arches) await build(arch)
} finally {
  await rm(stage, { recursive: true, force: true, maxRetries: 3 })
}
