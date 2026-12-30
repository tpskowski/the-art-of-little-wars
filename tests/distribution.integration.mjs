import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { unzipSync } from 'fflate'
import { api, startServer } from './server.mjs'
import pkg from '../package.json' with { type: 'json' }

for (const kind of ['host', 'demo']) {
  test('standalone ' + kind + ' ZIP starts from a clean directory', async t => {
    const zip = `dist/little-wars-${kind}-${pkg.version}-${process.platform}-${process.arch}.zip`
    const files = unzipSync(await readFile(zip))
    const demo = kind === 'demo'
    assert.equal('little-wars.lwmod' in files, demo)
    assert.equal(Object.keys(files).some(name => /fixture|node_modules|\.sqlite|\.test\.mjs/.test(name)), false)
    const root = await mkdtemp(join(tmpdir(), 'lw-extract-'))
    const dir = join(root, kind)
    let server
    t.after(async () => {
      if (server) await server.stop()
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    })
    for (const [name, data] of Object.entries(files)) {
      assert.ok(name.split('/').every(segment => /^[\w-][\w.-]*$/.test(segment)))
      const target = join(dir, name)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, data, { mode: name === 'little-wars' ? 0o755 : 0o644 })
    }
    const launcher = files[process.platform === 'win32' ? 'Start.cmd' : 'start.sh']
    assert.equal(new TextDecoder().decode(launcher).includes('--demo little-wars.lwmod'), demo)
    server = await startServer(join(root, 'data'), demo ? ['--demo', 'little-wars.lwmod'] : [], dir)
    const response = await fetch(server.base)
    const { data: health } = await api(server.base)('health')
    assert.equal(health.version, pkg.version)
    assert.equal(health.build, process.env.ALW_BUILD_REVISION || 'unknown')
    assert.equal(response.status, 200)
    const page = await response.text()
    assert.match(page, /The Art of Little Wars/)
    // Extracted releases use a fixed ZIP timestamp. A cached index from a
    // previous installation can otherwise reference a JS bundle that is gone.
    for (const entry of ['', 'index.html', 'standard.svg']) {
      const fresh = await fetch(new URL(entry, server.base), {
        headers: { 'If-Modified-Since': 'Fri, 01 Jan 2100 00:00:00 GMT' },
      })
      assert.equal(fresh.status, 200, 'update ' + (entry || '/'))
      assert.equal(fresh.headers.get('cache-control'), 'no-store')
      if (entry !== 'standard.svg') assert.equal(await fresh.text(), page)
      else await fresh.arrayBuffer()
    }
    const assets = Array.from(page.matchAll(/(?:href|src)="(\.\/[^"]+)"/g), match => match[1])
    assert.ok(assets.length >= 3)
    for (const asset of [...assets, './frontispiece.png']) {
      const result = await fetch(new URL(asset, server.base))
      assert.equal(result.status, 200, asset)
      if (asset.startsWith('./assets/')) assert.match(result.headers.get('cache-control'), /immutable/)
      assert.deepEqual(Buffer.from(await result.arrayBuffer()), await readFile(join('client/dist', asset)))
    }
    const setup = await api(server.base)('setup', 'POST', { username: 'test', password: 'test package password' })
    const releases = (await api(server.base, setup.cookie)('admin/releases')).data
    assert.equal(releases.length, demo ? 1 : 0)
    if (demo) {
      assert.equal(releases[0].manifest.id, 'little-wars')
      assert.ok(releases[0].available && releases[0].enabled)
      assert.deepEqual(Buffer.from(files['little-wars.lwmod']), await readFile('dist/little-wars.lwmod'))
    }
  })
}
