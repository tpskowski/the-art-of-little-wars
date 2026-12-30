import test from 'node:test'
import assert from 'node:assert/strict'
import { parseHTML } from 'linkedom'
import { discordMessages, rosterText } from '../client/src/rosterText.ts'

const { document, Element } = parseHTML('<html></html>')
globalThis.Element = Element
const root = document.createElement('div').attachShadow({mode:'open'})
const report = {summary: { name: 'First', description: 'Reserve' }, cost: { total: 200, scale: 1, unit: 'pts' }}

test('Discord uses the roster, skipping editor controls, hidden icons and references', () => {
  root.innerHTML = '<button>Add model</button><article id="print-roster"><header><h1>First</h1></header><section><h2>Auxiliary</h2><div><h3>Infantry · 200 pts</h3><p>10 models <span class="citation">Book</span></p></div></section></article>'
  const text = rosterText(root, 'Game', report)
  assert.match(text, /Auxiliary\s+Infantry · 200 pts\s+10 models/)
  assert.doesNotMatch(text, /Book|Add model/)
  root.innerHTML = '<pre class="print-roster">First\n  Infantry</pre>'
  assert.equal(rosterText(root, 'Game', report), 'Game\nFirst\n  Infantry')
})

test('card summary includes selected and unselected units without the picker or details', () => {
  root.innerHTML = '<section><h2>Ships</h2><button aria-pressed="true"><div><strong>One</strong><span>120</span></div></button><button aria-pressed="false"><strong>Two</strong> 80</button><button>Add</button></section><aside>Details</aside>'
  assert.equal(rosterText(root, 'Game', report), 'First\nGame\nReserve\n200 pts\n\nShips\n• One 120\n• Two 80')
})

test('Discord messages keep whole lines when possible and never split a surrogate pair', () => {
  const fence = String.fromCharCode(96).repeat(3)
  const line = 'a'.repeat(1991) + '🚀'
  const messages = discordMessages('header\n' + line + fence + '@everyone')
  assert.equal(messages.length, 3)
  for (const msg of messages) {
    assert.ok(msg.length <= 2000 && msg.isWellFormed())
    assert.equal(msg.split(fence).length, 3)
  }
  assert.equal(messages[0].slice(4, -4), 'header')
  assert.equal(messages.slice(1).map(m => m.slice(4, -4)).join(''), line + 'ˋˋˋ@everyone')
})
