import assert from 'node:assert/strict'
import test from 'node:test'
import { parseHTML } from 'linkedom'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { libraryUrl, parseRoute, rosterUrl } from '../client/src/workspace.ts'

test('short links keep their deployment prefix, roster, archive and recovery state', () => {
  const root = 'https://example.test/club/'
  const system = new URL(libraryUrl('battlefleet-gothic'), root)
  assert.equal(system.href, root + 'battlefleet-gothic')
  assert.equal(parseRoute(system.href).system, 'battlefleet-gothic')
  assert.equal(new URL('./api/v1/session', system).href, root + 'api/v1/session')
  const roster = new URL(rosterUrl('battlefleet-gothic', 'abc-123', 'draft-2'), system)
  assert.deepEqual(parseRoute(roster.href), parseRoute(root + '#/systems/battlefleet-gothic/lists/abc-123?draft=draft-2'))
  assert.equal(parseRoute(roster.href).draft, 'draft-2')
  assert.equal(parseRoute(roster.href).roster, 'abc-123')
  assert.equal(parseRoute(root + 'x?list=../invalid').roster, undefined)
  assert.equal(new URL('./', roster).href, root)
  assert.equal(parseRoute(root).system, undefined)
  assert.equal(parseRoute(root + 'index.html').system, undefined)
  assert.equal(parseRoute(new URL('./?archive', roster).href).all, true)
  assert.equal(parseRoute(root + '#/admin/accounts').accounts, true)
})

test('library and system pages reflect the registry and saved lists', async t => {
  // Render the real TSX without starting an HTTP listener or requiring a browser.
  const vite = await createServer({
    root: 'client', configFile: false, appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { Library } = await vite.ssrLoadModule('/src/Library.tsx')
  const { WorkspaceContext } = await vite.ssrLoadModule('/src/workspace.ts')
  const releases = [], lists = []
  function render(path = '', role = 'player', theme = 'light') {
    const value = { theme, account: { role }, index: { releases, lists }, drafts: [], queues: new Map() }
    const page = createElement(Library, parseRoute('https://example.test/' + path))
    const html = renderToStaticMarkup(createElement(WorkspaceContext.Provider, { value }, page))
    return parseHTML('<html><body>' + html + '</body></html>').document.body
  }
  assert.match(render().textContent, /No game systems installed/)
  assert.doesNotMatch(render().textContent, /Install a game system/)
  assert.match(render('', 'admin').textContent, /Install a game system/)

  const labels = { singular: 'fleet', plural: 'fleets', count: 'ships' }
  const manifest = { id: 'sea', title: 'High Seas', version: '1.0.0', labels }
  releases.push({ manifest, available: true, enabled: true, digest: 'v1', assetBase: 'assets/v1/', badges: ['legions/imperial-fists.svg', 'allegiances/loyalist.svg'] })
  assert.equal(render().querySelector('.system-card').getAttribute('href'), './sea')
  assert.equal(render().querySelector('.list-count').textContent, '0 fleets')
  assert.match(render('sea').textContent, /No fleets yet/)
  assert.match(render('missing').textContent, /Game system unavailable/)
  assert.doesNotMatch(render('missing').textContent, /New fleet/)

  releases.unshift({ manifest: { ...manifest, title: 'New Seas', version: '2.0.0' },
    available: false, enabled: true, digest: 'v2' })
  const pin = { ...manifest, digest: 'v1' }
  lists.push(
    { id: '1', release: pin, summary: { name: 'North', accent: '#efbd39', description: 'Imperial Fists · Loyalist', status: 'invalid', cost: { total: 320, known: 320, scale: 1, target: 500, unit: 'pts' } }, archived: false, updatedAt: 3 },
    { id: '2', release: pin, summary: { name: 'South', status: 'incomplete' }, archived: false, updatedAt: 2 },
    { id: '3', release: { id: 'land', title: 'Lowlands', digest: 'gone' },
      summary: { name: 'Infantry' }, archived: false, updatedAt: 1 },
  )
  const home = render()
  assert.equal(home.querySelector('.page-heading, input[type="file"]'), null)
  assert.doesNotMatch(home.textContent, /Import JSON|New fleet|Game systems/)
  assert.equal(home.querySelectorAll('.system-card').length, 2)
  assert.equal(home.querySelector('[href="./sea"] h2').textContent, 'High Seas')
  assert.equal(home.querySelector('[href="./sea"] .list-count').textContent, '2 fleets')
  assert.match(home.textContent, /South/)
  assert.match(home.textContent, /Infantry/)
  const sea = render('sea')
  assert.match(sea.textContent, /Import JSON/)
  assert.equal(sea.querySelector('.subsystem-logo'), null)
  releases[1].subsystemLogos = ['assets/library/subsystems/high-seas-xr.png']
  lists[0].summary.subsystem = 'High Seas XR'
  lists[1].summary.subsystem = 'Missing artwork'
  for (const page of [render(), render('sea'), render('?lists')]) {
    assert.equal(page.querySelectorAll('.subsystem-logo').length, 1)
    const logo = page.querySelector('.list-data strong + .subsystem-logo')
    assert.equal(logo.getAttribute('src'), './api/v1/assets/v1/assets/library/subsystems/high-seas-xr.png')
    assert.equal(logo.getAttribute('alt'), 'High Seas XR')
    assert.equal(logo.previousElementSibling.textContent, '320 pts')
    const time = page.querySelector('time')
    assert.equal(time.textContent, new Date(3).toLocaleDateString(undefined, { dateStyle: 'medium' }))
    assert.equal(time.getAttribute('title'), new Date(3).toLocaleString())
  }
  assert.match(sea.textContent, /New fleet/)
  assert.match(sea.textContent, /North/)
  assert.doesNotMatch(sea.textContent, /Infantry|Archived/)
  assert.equal(sea.querySelector('.list-name').getAttribute('href'), './sea?list=1')
  assert.equal(sea.querySelector('.list-data').textContent, '320 pts')
  assert.doesNotMatch(sea.querySelector('.list-row').textContent, /Invalid|1\.0\.0/)
  for (const view of [home, sea]) {
    assert.match(view.querySelector('.list-badge').closest('.recent-list, .list-row').getAttribute('style'), /--row-accent:\s*#efbd39/)
    assert.equal(view.querySelector('.list-badge').previousSibling.textContent, 'North')
    assert.doesNotMatch(view.textContent, /Loyalist/)
    assert.deepEqual([...view.querySelectorAll('.list-badge')].map(img => img.getAttribute('src')),
      ['./api/v1/assets/v1/legions/imperial-fists.svg'])
  }
  const archive = render('sea?archive')
  assert.doesNotMatch(archive.textContent, /Incomplete/)
  assert.match(archive.textContent, /South/)
  assert.match(archive.textContent, /North/)
  assert.ok(sea.querySelector('[aria-label="Delete North"]'))
  assert.doesNotMatch(sea.textContent, /Archived/)
  assert.match(render('land').textContent, /No enabled release/)
  assert.doesNotMatch(render('land').textContent, /New list/)
  assert.equal(render('?lists').querySelectorAll('.list-row').length, 3)
  releases[0].available = true
  releases[0].manifest.capabilities = ['auto-migrate']
  assert.match(render('sea').textContent, /Earlier version/)
  assert.match(render().textContent, /Earlier version/)
  assert.match(render('sea?archive').textContent, /Earlier version/)
  assert.equal(render('sea').querySelector('[aria-label="Preview upgrade"]'), null)
  releases[0].manifest.capabilities = ['migrate']
  assert.match(render('sea').textContent, /Automatic update unavailable/)
  assert.ok(render('sea').querySelector('[aria-label="Preview upgrade"]'))
  releases[0].available = false

  const gothic = { ...manifest, id: 'battlefleet-gothic', title: 'Battlefleet Gothic' }
  releases.push({ manifest: gothic, available: true, enabled: true, digest: 'gothic' })
  // An older release with a familiar id must not get host-bundled artwork.
  assert.equal(render().querySelector('[href="./battlefleet-gothic"] .card-title').textContent, gothic.title)
  const illustrated = { manifest: { ...gothic, version: '1.1.0' }, available: true, enabled: true,
    digest: 'new-art', assetBase: 'assets/new-art/', hasCard: true, hasBanner: true, hasLogo: true }
  releases.unshift(illustrated)
  for (let i = 0; i < 4; i++) lists.push({
    id: 'g' + i, release: gothic, summary: { name: 'Patrol ' + i }, archived: false, updatedAt: 0,
  })
  const card = render().querySelector('[href="./battlefleet-gothic"]')
  assert.equal(card.querySelector('img').getAttribute('alt'), gothic.title)
  assert.equal(card.querySelector('img').getAttribute('src'), './api/v1/assets/new-art/assets/library/card.jpg')
  assert.equal(render(gothic.id).querySelector('.system-heading img').getAttribute('src'),
    './api/v1/assets/new-art/assets/library/banner.jpg')
  const logo = render(gothic.id).querySelector('.system-heading h1 img')
  assert.equal(logo.getAttribute('alt'), gothic.title)
  assert.equal(logo.getAttribute('src'), './api/v1/assets/new-art/assets/library/logo.png')
  for (const page of [render(), render('?lists')]) {
    const mark = page.querySelector('.list-wordmark')
    assert.equal(mark.hasAttribute('data-system'), false)
    assert.equal(mark.getAttribute('title'), gothic.title)
    assert.equal(mark.querySelector('img').getAttribute('alt'), gothic.title)
    assert.equal(mark.querySelector('img').getAttribute('src'), './api/v1/assets/new-art/assets/library/logo.png')
  }
  illustrated.hasListLogo = illustrated.hasDarkListLogo = true
  for (const [theme, file] of [['light', 'list-logo.png'], ['dark', 'list-logo-dark.png']]) {
    const logo = render('', 'player', theme).querySelector('.list-wordmark img')
    assert.equal(logo.getAttribute('src'), './api/v1/assets/new-art/assets/library/' + file)
  }
  illustrated.enabled = false
  assert.equal(render().querySelector('.list-wordmark'), null)
  assert.equal(render(gothic.id).querySelector('.system-heading h1').textContent, gothic.title)
  assert.ok(render().querySelector('[href="./battlefleet-gothic"] .card-title'))
  illustrated.enabled = true
  assert.equal(card.querySelector('.list-count').textContent, '4 fleets')
  assert.equal(card.textContent.trim(), '4 fleets')

  for (const [id, title, singular, plural, count] of [
    ['horus-heresy', 'Horus Heresy', 'Battle Group', 'Battle Groups', 'detachments'],
    ['legions-imperialis', 'Legions Imperialis', 'Army', 'Armies', 'formations'],
    ['little-wars', 'Little Wars', 'force', 'forces', 'pieces'],
    ['old-world', 'Warhammer: The Old World', 'army', 'armies', 'models'],
    ['brand-new', 'An independent game', 'crew', 'crews', 'members'],
  ]) {
    const game = { ...manifest, id, title, labels: { singular, plural, count } }
    releases.push({ manifest: game, available: true, enabled: true, digest: id, assetBase: 'assets/' + id + '/', hasCard: true })
    const titleCard = () => render().querySelector('[href="./' + id + '"]')
    assert.equal(titleCard().querySelector('img').getAttribute('alt'), title)
    assert.equal(titleCard().querySelector('img').getAttribute('src'), './api/v1/assets/' + id + '/assets/library/card.jpg')
    assert.equal(titleCard().textContent.trim(), '0 ' + plural)
    lists.push({ id: id + '-1', release: game, summary: { name: 'Muster' }, archived: false, updatedAt: 0 })
    assert.equal(titleCard().textContent.trim(), '1 ' + singular)
    const system = render(id)
    assert.ok(system.textContent.includes('New ' + singular))
    assert.equal(system.querySelector('input[type=search]').getAttribute('placeholder'), 'Search ' + plural)
  }

  // Multiple screens of games include releases without any lists or title art.
  for (let i = 0; i < 25; i++) {
    const game = { ...manifest, id: 'test-' + i, title: 'Game ' + i }
    releases.push({ manifest: game, available: true, enabled: true, digest: game.id })
    if (i < 12) lists.push({ id: 't' + i, release: game, summary: { name: 'Test ' + i }, archived: false, updatedAt: 0 })
  }
  const full = render()
  const cards = full.querySelectorAll('.system-card')
  assert.equal(cards.length, 33)
  assert.ok(full.querySelector('.system-card[href="./test-24"]'))
  const filter = full.querySelector('select[aria-label="Filter recent lists by game"]')
  assert.equal(filter.querySelectorAll('option').length, cards.length + 1)
  assert.equal(filter.querySelector('option[value=""]').textContent, 'All games')
  assert.equal(filter.querySelector('option[value="little-wars"]').textContent, 'Little Wars')
  assert.equal(filter.querySelectorAll('option[value="sea"]').length, 1)
  const recent = full.querySelectorAll('.recent-list')
  assert.equal(recent.length, 10)
  assert.deepEqual(Array.from(recent, row => row.querySelector('.recent-name').textContent),
    lists.filter(item => !item.archived).slice(0, 10).map(item => item.summary.name))
})
