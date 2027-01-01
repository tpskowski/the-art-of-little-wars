import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'vite'

test('Chrome prints the configured pages and protects the parent document', async t => {
  const chrome = process.env.CHROME_BIN || [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium',
  ].find(existsSync)
  assert.ok(chrome, 'Set CHROME_BIN to the Chrome or Chromium executable.')
  const dir = await mkdtemp(join(tmpdir(), 'alw-print-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  const [{ output }] = await build({
    configFile: false, logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, lib: { entry: resolve('tests/print-browser.mjs'), formats: ['iife'], name: 'PrintTest' } },
  })
  const script = output.find(item => item.type === 'chunk').code
  const css = output.find(item => item.fileName.endsWith('.css')).source
  const page = join(dir, 'test.html')
  await writeFile(page, '<!doctype html><style>' + css + '</style><body><script>' +
    script.replaceAll('</script', '<\\/script') + '</script></body>')
  for (const [mode, pages] of [['dialog', 1], ['sheet', 3]]) {
    const pdf = join(dir, mode + '.pdf')
    const { stdout } = await promisify(execFile)(chrome, [
      '--headless', '--no-first-run', '--disable-background-networking', '--disable-gpu',
      '--user-data-dir=' + join(dir, mode), '--virtual-time-budget=10000', '--no-pdf-header-footer',
      '--dump-dom', '--print-to-pdf=' + pdf, pathToFileURL(page).href + '#' + mode,
    ], { windowsHide: true, timeout: 45000, maxBuffer: 4 * 1024 * 1024 })
    assert.equal(stdout.match(/data-print-test="([^"]+)"/)?.[1], 'passed', stdout.slice(-400))
    const bytes = await readFile(pdf, 'latin1')
    // Chromium writes a separate page object and MediaBox for each page.
    assert.equal(bytes.match(/\/Type\s*\/Page\b/g)?.length, pages, mode)
    if (mode === 'sheet') {
      const box = bytes.match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/)
      assert.ok(box && Math.abs(Number(box[1]) - 420) < 3 && Math.abs(Number(box[2]) - 595) < 3, 'A5 paper')
    }
  }
})
