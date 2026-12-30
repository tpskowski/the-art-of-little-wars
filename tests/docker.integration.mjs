import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { exerciseLibrary } from './host-lifecycle.mjs'
import { api } from './server.mjs'

function docker(args, { input, status = 0, timeout = 30000, build = false } = {}) {
  const result = spawnSync('docker', args, {
    windowsHide: true, encoding: 'utf8', timeout, input, stdio: build ? 'inherit' : 'pipe',
  })
  if (result.error?.code === 'ENOENT') throw Error('Install Docker with Buildx to run the image tests.')
  if (result.error) throw result.error
  const output = (result.stdout ?? '') + (result.stderr ?? '')
  if (input) assert.ok(!output.includes(input.trim()), 'password appeared in output')
  assert.equal(result.status, status, 'docker ' + args.join(' ') + '\n' + output)
  return status === 0 ? result.stdout?.trim() : output
}

const platforms = process.env.ALW_TEST_PLATFORMS?.split(',') ??
  [docker(['version', '--format', '{{.Server.Os}}/{{.Server.Arch}}'])]

for (const platform of platforms) {
  test('production Docker image on ' + platform, async t => {
    assert.match(platform, /^linux\/(amd64|arm64)$/)
    const name = 'alw-test-' + randomUUID()
    const image = process.env.ALW_TEST_IMAGE || name + ':local'
    const opts = ['--platform', platform, '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges']
    const mount = ['--volume', name + ':/data']
    if (!process.env.ALW_TEST_IMAGE) docker(['buildx', 'build', '--load', '--platform', platform, '-t', image, '.'],
      { build: true, timeout: 3600000 })
    let id, volume
    t.after(() => {
      try {
        if (id) docker(['rm', '-f', id])
        if (volume) docker(['volume', 'rm', volume])
      } finally {
        if (!process.env.ALW_TEST_IMAGE) docker(['image', 'rm', image])
      }
    })
    const [metadata] = JSON.parse(docker(['image', 'inspect', image]))
    assert.equal(metadata.Os + '/' + metadata.Architecture, platform)
    assert.equal(metadata.Config.User, '10001:10001')
    assert.deepEqual(metadata.Config.Healthcheck.Test, ['CMD', 'little-wars', '--healthcheck'])
    volume = docker(['volume', 'create', name])

    // No published service on a fresh library, and no fallback path on a bad mount.
    const once = (args, options) => {
      id = docker(['create', '-i', ...opts, ...args])
      const output = docker(['start', '-ai', id], options)
      docker(['rm', id])
      id = undefined
      return output
    }
    assert.match(once(['-v', name + ':/data:ro', image, '--init-admin', 'keeper'],
      { input: randomUUID(), status: 1 }), /read.?only|permission denied|unable to open database/i)
    assert.match(once([...mount, image], { status: 1 }), /--init-admin/)
    const credentials = { username: 'keeper', password: randomUUID() }
    const init = [...mount, image, '--init-admin', credentials.username]
    once(init, { input: credentials.password + '\n' })
    assert.match(once(init, { input: randomUUID(), status: 1 }), /already complete/)
    assert.match(once([...mount, image, '--init-admin', 'other'],
      { input: randomUUID(), status: 1 }), /already complete/)

    async function ready() {
      for (let n = 0; n < 60; n++) {
        const state = JSON.parse(docker(['inspect', '--format', '{{json .State}}', id]))
        if (!state.Running || state.Health.Status === 'unhealthy') break
        if (state.Health.Status === 'healthy') {
          const address = docker(['port', id, '4370/tcp'])
          assert.match(address, /^127\.0\.0\.1:\d+$/)
          const base = 'http://' + address + '/'
          const page = await fetch(base)
          assert.equal(page.status, 200)
          assert.match(await page.text(), /The Art of Little Wars/)
          return base
        }
        await delay(500)
      }
      assert.fail('Container did not become healthy: ' + docker(['logs', id]))
    }
    function start() {
      id = docker(['run', '-d', ...opts, ...mount, '--health-interval=2s',
        '--publish', '127.0.0.1::4370', image])
      return ready()
    }
    function stop() {
      docker(['stop', '--time', '20', id])
      assert.equal(docker(['inspect', '--format', '{{.State.ExitCode}}', id]), '0', 'clean SIGTERM exit')
    }
    const hostApi = await exerciseLibrary(await start(), credentials, () => {
      docker(['restart', '--time', '20', id])
      return ready()
    }, () => {
      stop()
      docker(['rm', id])
      id = undefined
      return start()
    })
    const backup = (...args) => JSON.parse(docker(['exec', id, 'little-wars', 'backup', ...args, '--json'])).data
    const point = backup('create', 'full', '--require-rehearsal', '--reason', 'upgrade')
    assert.equal(backup('verify', point.id).alw.counts.revisions, 3)
    stop()
    docker(['rm', id])
    id = undefined
    const replacement = JSON.parse(once([...mount, image, 'backup', 'restore', point.id, '--replace', '--confirm', '--json']))
    assert.ok(replacement.data.rollbackId)
    const base = await start()
    const { cookie } = await api(base)('login', 'POST', credentials)
    assert.equal((await api(base, cookie)('systems')).data.length, 2)
    assert.equal((await api(base, cookie)('rosters')).data.length, 1)
    stop()
    if (process.env.ALW_TEST_RESULT)
      writeFileSync(process.env.ALW_TEST_RESULT, JSON.stringify({ platform, hostApi }))
    t.diagnostic('Built and ran ' + platform)
  })
}
