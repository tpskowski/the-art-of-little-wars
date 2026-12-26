import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createServer } from 'vite'

const { values } = parseArgs({
  options: { port: { type: 'string' }, host: { type: 'string' }, strictPort: { type: 'boolean' } },
})
const binary = process.platform === 'win32' ? 'little-wars.exe' : 'little-wars'
const executable = resolve(process.env.CARGO_TARGET_DIR || 'target', 'debug', binary)
const server = spawn(executable, [], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
const started = Promise.withResolvers()
let vite
let stopping = false

async function stop(code) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  if (server.exitCode === null && !server.signalCode) server.kill()
  await vite?.close()
}

server.stdout.setEncoding('utf8')
server.stdout.on('data', text => {
  process.stdout.write(text)
  if (text.includes('http://')) started.resolve()
})
server.on('error', error => started.reject(error))
server.once('exit', code => {
  if (!stopping) {
    started.reject(new Error('The Rust server exited during startup.'))
    void stop(code ?? 1)
  }
})
process.once('SIGINT', () => void stop(0))
process.once('SIGTERM', () => void stop(0))

try {
  await started.promise
  vite = await createServer({
    configFile: resolve('client/vite.config.ts'),
    server: {
      host: values.host ?? '127.0.0.1',
      port: values.port ? Number(values.port) : 5173,
      strictPort: values.strictPort,
    },
  })
  if (!stopping) {
    await vite.listen()
    vite.printUrls()
  } else await vite.close()
} catch (error) {
  console.error(error.message)
  await stop(1)
}
