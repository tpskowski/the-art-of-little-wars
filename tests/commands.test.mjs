import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { exerciseLibrary } from './host-lifecycle.mjs'
import { startServer } from './server.mjs'

test('one-time offline setup, health probe and persistent host lifecycle', async t => {
  const data = await mkdtemp(join(tmpdir(), 'alw-cli-'))
  let server
  t.after(async () => {
    await server?.stop()
    await rm(data, { recursive: true, force: true, maxRetries: 3 })
  })
  const exe = resolve(process.env.CARGO_TARGET_DIR || 'target', 'debug',
    process.platform === 'win32' ? 'little-wars.exe' : 'little-wars')
  const env = { ...process.env, LW_DATA_DIR: data, LW_CLIENT_DIR: 'client/dist',
    LW_ADDR: '0.0.0.0:0', LW_SESSION_SECONDS: '3600' }
  function run(args, status, input = '') {
    const result = spawnSync(exe, args, { env, input, windowsHide: true, encoding: 'utf8', timeout: 15000 })
    if (result.error) throw result.error
    assert.equal(result.status, status, result.stderr)
    if (input.trim()) assert.ok(!(result.stdout + result.stderr).includes(input.trim()))
    return result.stderr
  }
  const credentials = { username: 'keeper', password: ' ' + randomUUID() + ' ' }
  const init = ['--init-admin', credentials.username]
  assert.match(run([], 1), /--init-admin/)
  assert.match(run([...init, 'extra'], 1), /Unexpected arguments/)
  for (const password of ['', 'short', 'a'.repeat(513), randomUUID() + '\nsecond line']) {
    assert.match(run(init, 1, password), /password/)
  }
  run(init, 0, credentials.password + '\r\n')
  assert.match(run(init, 1, randomUUID()), /already complete/)
  assert.match(run(['--init-admin', 'another'], 1, randomUUID()), /already complete/)
  const start = async () => {
    server = await startServer(data)
    env.LW_ADDR = '0.0.0.0:' + new URL(server.base).port
    run(['--healthcheck'], 0)
    return server.base
  }
  const restart = async () => {
    const exit = await server.stop()
    if (process.platform !== 'win32') assert.deepEqual(exit, [0, null], 'clean SIGTERM exit')
    run(['--healthcheck'], 1)
    return start()
  }
  await exerciseLibrary(await start(), credentials, restart, restart)
})
