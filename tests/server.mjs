import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'

export async function startServer(data, args = [], distribution, packageOrigin = '') {
  const target = process.env.CARGO_TARGET_DIR || 'target'
  const exe = resolve(distribution || resolve(target, 'debug'), process.platform === 'win32' ? 'little-wars.exe' : 'little-wars')
  const child = spawn(exe, args, {
    windowsHide: true,
    cwd: distribution,
    stdio: ['ignore', 'pipe', 'inherit'],
    // Disposable hosts must never use an operator's recovery key.
    env: { ...process.env, LW_BACKUP_KEY_FILE: undefined,
      LW_ADDR: '127.0.0.1:0', LW_DATA_DIR: data, LW_CLIENT_DIR: 'client/dist',
      LW_SESSION_SECONDS: '3600', LW_SECURE_COOKIE: '0', LW_LOCAL_PACKAGE_ORIGIN: packageOrigin },
  })
  const exit = once(child, 'exit')
  const stop = async () => {
    if (child.exitCode === null && !child.signalCode) child.kill()
    return exit
  }
  const timer = setTimeout(() => child.kill(), 15000)
  const output = createInterface({ input: child.stdout })
  try {
    for await (const line of output) {
      const base = line.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]
      if (base) return { base, stop }
    }
    throw Error('Server stopped before listening. Run node tools/cargo.mjs build first.')
  } catch (error) {
    await stop()
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export function api(base, cookie = '') {
  return async function call(path, method = 'GET', body, status = 200, revision) {
    const headers = { cookie, 'X-Little-Wars': '1' }
    if (revision !== undefined) headers['If-Match'] = '"' + revision + '"'
    if (body && !(body instanceof Uint8Array)) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(body)
    }
    const response = await fetch(base + 'api/v1/' + path, { method, body, headers })
    const text = await response.text()
    assert.equal(response.status, status, method + ' ' + path + ' returned ' + response.status + ' ' + text.slice(0, 500))
    const data = response.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(text) : text
    return { data, cookie: response.headers.get('set-cookie')?.split(';')[0], headers: response.headers }
  }
}
