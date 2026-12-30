import assert from 'node:assert/strict'
import test from 'node:test'
import { subsystemChoices } from '../sdk/subsystems.ts'
import { fixture } from './fixture.mjs'
import { inspect, summarize } from '../client/src/modules.ts'

test('ruleset titles survive inspection and saving within the summary limits', () => {
  const report = subsystem => inspect({ inspect: () => ({
    status: 'valid', summary: { name: 'List', subsystem }, findings: [],
  }) }, {})
  assert.equal(summarize(report('Field battle')).subsystem, 'Field battle')
  assert.equal('subsystem' in summarize(report(undefined)), false)
  for (const invalid of ['', ' ', 1, 'bad\nname', 'é'.repeat(49)])
    assert.throws(() => report(invalid), /unreadable inspection/)
})

test('optional subsystems preserve module order and allow text-only choices', () => {
  assert.deepEqual(subsystemChoices({}), [])
  const choices = [{ id: 'solo', title: 'Solo' }, { id: 'co-op', title: 'Co-op', card: 'assets/co-op.jpg' }]
  assert.deepEqual(subsystemChoices({ subsystems: choices }), choices)
  for (const subsystems of [null, [], [choices[0], choices[0]], [{ id: 'a', title: ' ' }],
    [{ ...choices[0], card: '../outside.jpg' }], [{ ...choices[0], card: 'https://example.org/image.png' }]]) {
    assert.throws(() => subsystemChoices({ subsystems }), /subsystem/)
  }
})

test('the packer checks cards and inspects every subsystem as well as the default', async () => {
  const rules = [
    'export const subsystems = [{id:"solo",title:"Solo"},{id:"team",title:"Team",card:"team.jpg"}]',
    'export function create({subsystem}) { return { mode: subsystem ?? "default" } }',
    'export function inspect(doc) {',
    '  if (doc.mode === "team") throw Error("broken team setup")',
    '  return {status:"valid",summary:{name:doc.mode},findings:[]}',
    '}'
  ].join('\n')
  await assert.rejects(fixture('1.0.0', { 'rules.mjs': rules }), /Missing subsystem card/)
  const art = { 'team.jpg': Buffer.from([0xff, 0xd8, 0xff, 0xd9]) }
  await assert.rejects(fixture('1.0.0', { ...art, 'rules.mjs': rules }), /broken team setup/)
  await assert.rejects(fixture('1.0.0', { ...art, 'rules.mjs': rules.replace('=== "team"', '=== "default"') }), /broken team setup/)
  await fixture('1.0.0', { ...art, 'rules.mjs': rules.replace('=== "team"', '=== "missing"') })
})
