// The disposable fixture has no game concepts. Its two versions use different styling.
import { mkdir, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { packDirectory } from '../sdk/pack.mjs'

export async function fixture(version = '1.0.0', overrides = {}) {
  const manifest = {
    id: 'test-field', title: 'Test field', version, hostApi: 1, documentSchema: 1,
    catalog: 'catalog.json', rules: 'rules.mjs', ui: 'ui/index.mjs', styles: 'ui/style.css',
    labels: { singular: 'note', plural: 'notes', count: 'entries' },
    ...(version === '2.0.0' ? { capabilities: ['auto-migrate'] } : {}),
  }
  const files = {
    'manifest.json': JSON.stringify(manifest),
    'catalog.json': '{}',
    'rules.mjs': [
      'export function create() { return { text: "" } }',
      'export function inspect(doc) {',
      '  if (typeof doc.text !== "string") throw Error("Expected a note")',
      '  return { status: "valid", findings: [], summary: { name: doc.text.trim() || "New note" } }',
      '}',
      'export function migrate(from, doc) { return { document: doc, changes: [] } }',
    ].join('\n'),
    'ui/index.mjs': [
      'export function mount(root, session) {',
      '  const input = document.createElement("input")',
      '  input.setAttribute("aria-label", "Note")',
      '  input.value = session.snapshot.document.text',
      '  input.addEventListener("input", () => session.change({text: input.value}))',
      '  root.append(input)',
      '  return {update(s) {input.value = s.document.text}, dispose() {input.remove()}}',
      '}',
    ].join('\n'),
    'ui/style.css': 'input { border: 4px solid ' + (version === '1.0.0' ? 'steelblue' : 'orchid') + '; padding: 20px; }',
    ...overrides,
  }
  const dir = await mkdtemp(join(tmpdir(), 'lw-test-'))
  try {
    await mkdir(join(dir, 'ui'))
    await mkdir(join(dir, 'legions'))
    await mkdir(join(dir, 'assets/library/subsystems'), { recursive: true })
    for (const [name, body] of Object.entries(files)) await writeFile(join(dir, name), body)
    return await packDirectory(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await mkdir('.work', { recursive: true })
  for (const version of ['1.0.0', '2.0.0']) {
    await writeFile('.work/fixture-' + version + '.lwmod', await fixture(version))
  }
}
