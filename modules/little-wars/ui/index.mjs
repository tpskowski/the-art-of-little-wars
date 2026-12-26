import { countLimit, points, quantity, timeFor } from '../rules.mjs'
import { template } from './templates.mjs'

function rankLabel(n) {
  const ranks = Math.floor(n / 10)
  const left = n % 10
  if (ranks === 0) return n ? '1 rank of ' + n : 'No ranks'
  return quantity(ranks, 'rank') + ' of 10' + (left ? ' + ' + left : '')
}

function advice(report) {
  const notes = report.findings.filter(f => f.code === 'force.crew' || f.code === 'force.proportions')
  if (!report.summary.count) return [['Start', 'Add pieces to build your force.']]
  if (!notes.length) return [['Balance', 'Your mix of infantry, cavalry and guns fits Wells’s suggested proportions.']]
  return notes.map(note => [note.code === 'force.crew' ? 'Crew' : 'Balance', note.message])
}

export function mount(root, session) {
  const { pieces, guidance } = session.catalog
  let snapshot = session.snapshot
  let layout = snapshot.settings.layout === 'parade' ? 'parade' : 'ledger'
  let sheet = false
  const listeners = new AbortController()
  const { signal } = listeners
  root.innerHTML = template(session.catalog)
  const one = selector => root.querySelector(selector)
  const all = selector => root.querySelectorAll(selector)
  const show = (selector, value) => {
    for (const el of all(selector)) el.textContent = value
  }
  const title = one('.name')
  const error = one('.input-error')
  const images = new Map(pieces.map(piece => [piece.id, session.asset(piece.image)]))
  const blues = new Map()

  // The two sides use the same original tin figures. Only the painted
  // uniform colours change. The gun, horse and scenery keep their colours.
  for (const piece of pieces.filter(p => p.id !== 'guns')) {
    fetch(images.get(piece.id), { signal }).then(response => {
      if (!response.ok) throw new Error('Missing figure')
      return response.text()
    }).then(svg => {
      if (signal.aborted) return
      const uniform = svg.replaceAll('#ca3c2e', '#325b97').replaceAll('#9f2520', '#1d3c71')
        .replaceAll('#fa7951', '#6c9acf')
      blues.set(piece.id, URL.createObjectURL(new Blob([uniform], { type: 'image/svg+xml' })))
      paint()
    }).catch(() => { /* Keep the original plate if the optional blue variant cannot load. */ })
  }

  function paint() {
    for (const img of all('[data-image]')) {
      const id = img.dataset.image
      const url = (snapshot.document.side === 'blue' && blues.get(id)) || images.get(id)
      if (img.src !== url) img.src = url
    }
  }

  function parade(doc) {
    for (const { id } of pieces) {
      const n = doc[id]
      const gun = id === 'guns'
      const limit = gun ? 15 : 150
      const box = one('[data-ranks-for="' + id + '"]')
      const count = Math.min(limit, n)
      show('[data-size="' + id + '"]', gun ? quantity(n, 'gun') : n + (id === 'infantry' ? ' foot' : ' horse'))
      show('[data-ranks="' + id + '"]', n > limit ? 'Showing ' + count + ' of ' + n : gun ? '' : rankLabel(n))
      if (box.dataset.figures === String(count)) continue
      box.dataset.figures = count
      const ranks = document.createDocumentFragment()
      for (let i = 0; i < count; i++) {
        const img = document.createElement('img')
        img.dataset.image = id
        img.alt = ''
        ranks.append(img)
      }
      box.replaceChildren(ranks)
    }
  }

  function render() {
    const { document: doc, report } = snapshot
    const { total, target } = report.cost
    root.dataset.side = doc.side
    root.dataset.status = report.status
    if (title.value !== doc.name) title.value = doc.name
    const side = doc.side === 'red' ? 'blue' : 'red'
    const flag = one('.standard')
    flag.title = 'Switch to the ' + side + ' army'
    flag.setAttribute('aria-label', flag.title)
    one('.workbench').hidden = sheet
    one('.muster').hidden = !sheet
    for (const view of ['parade', 'ledger']) {
      one('.' + view).hidden = view !== layout
      one('[data-action="' + view + '"]').setAttribute('aria-pressed', String(view === layout))
    }
    if (layout === 'parade') parade(doc)
    paint()
    for (const { id, price } of pieces) {
      show('[data-number="' + id + '"]', doc[id])
      show('[data-subtotal="' + id + '"]', points(doc[id] * price))
      for (const box of all('[data-piece="' + id + '"]')) {
        const input = box.querySelector('input')
        const editing = input.getRootNode().activeElement === input
        if (!editing || (input.value && !input.hasAttribute('aria-invalid') && Number(input.value) !== doc[id])) {
          input.value = String(doc[id])
        }
        input.setAttribute('aria-valuenow', doc[id])
        box.querySelector('[data-step="-1"]').disabled = doc[id] === 0
        box.querySelector('[data-step="1"]').disabled = doc[id] >= countLimit
      }
    }
    const troops = doc.infantry + doc.cavalry
    const ready = total === target
    const message = ready ? 'Force complete' : points(Math.abs(total - target)) +
      (Math.abs(total - target) === 2 ? ' point ' : ' points ') + (total > target ? 'over budget' : 'remaining')
    show('[data-status]', (ready ? '✓  ' : '') + message)
    show('[data-total]', points(total))
    show('[data-soldiers]', troops)
    show('[data-count]', report.summary.count)
    show('[data-strength]', quantity(troops, 'soldier') + ' · ' + quantity(doc.guns, 'gun') + ' · ' + quantity(report.summary.count, 'piece'))
    show('[data-time]', timeFor(doc, guidance))
    show('.sheet-name', report.summary.name)
    one('.meter div').style.width = Math.min(total / target * 100, 100) + '%'
    for (const area of all('.advice')) {
      area.replaceChildren(...advice(report).map(([label, text]) => {
        const line = document.createElement('p')
        const heading = document.createElement('em')
        heading.textContent = label
        line.append(heading, text)
        return line
      }))
    }
  }

  function change(patch) {
    error.hidden = true
    session.change({ ...snapshot.document, ...patch })
  }
  function step(box, by) {
    const key = box.dataset.piece
    const n = Math.max(0, Math.min(countLimit, snapshot.document[key] + by))
    if (n !== snapshot.document[key]) change({ [key]: n })
  }

  root.addEventListener('input', ({ target }) => {
    if (target === title) { change({ name: target.value }); return }
    const box = target.closest('.stepper')
    if (!box || !target.value) return
    if (!/^\d+$/.test(target.value) || Number(target.value) > countLimit) {
      target.setAttribute('aria-invalid', 'true')
      error.hidden = false
      error.textContent = 'Use a whole number between 0 and ' + countLimit + '. The last valid count has been kept.'
      return
    }
    target.removeAttribute('aria-invalid')
    error.hidden = true
    const key = box.dataset.piece
    if (Number(target.value) !== snapshot.document[key]) change({ [key]: Number(target.value) })
  }, { signal })

  root.addEventListener('focusout', ({ target }) => {
    const box = target.closest('.stepper')
    if (box && target.matches('input')) {
      target.value = snapshot.document[box.dataset.piece]
      target.removeAttribute('aria-invalid')
      error.hidden = true
    }
  }, { signal })

  root.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target.matches('input')) event.target.blur()
    const box = event.target.closest('.stepper')
    if (box && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault()
      step(box, event.key === 'ArrowUp' ? 1 : -1)
    }
  }, { signal })

  root.addEventListener('click', event => {
    const button = event.target.closest('button')
    if (!button) return
    if (button.dataset.step) return step(button.closest('.stepper'), Number(button.dataset.step))
    const action = button.dataset.action
    if (action === 'side') {
      const { name, side } = snapshot.document
      const next = side === 'blue' ? 'red' : 'blue'
      const defaultName = next === 'red' ? 'The Red Army' : 'The Blue Army'
      change({ side: next, name: /^The (Red|Blue) Army$/.test(name) ? defaultName : name })
      return
    }
    if (action === 'muster' || action === 'return') {
      sheet = action === 'muster'
      render()
      one(sheet ? '.return' : '.' + layout + ' .open-sheet').focus({ preventScroll: true })
      window.scrollTo(0, 0)
    } else if (action === 'ledger' || action === 'parade') {
      layout = action
      session.setSettings({ ...snapshot.settings, layout })
      render()
    }
  }, { signal })

  render()
  return {
    update(next) {
      snapshot = next
      render()
    },
    focus(target) {
      sheet = false
      layout = 'ledger'
      render()
      const id = pieces.some(piece => piece.id === target) ? target : 'infantry'
      one('.ledger [data-piece="' + id + '"] input').select()
    },
    dispose() {
      listeners.abort()
      for (const url of blues.values()) URL.revokeObjectURL(url)
      root.replaceChildren()
    },
  }
}
