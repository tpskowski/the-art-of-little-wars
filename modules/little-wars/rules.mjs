// One selection variant from H. G. Wells's Little Wars, chapter III.
// All prices, subtotals and allowances are integer half-points.
let catalog
export const countLimit = 9999

export function configure(data) {
  if (data?.preset?.scale !== 2 || data.pieces.map(p => p.id).join() !== 'infantry,cavalry,guns') {
    throw new Error('This release needs the Little Wars half-point catalog.')
  }
  catalog = data
}

export function create(setup = {}) {
  const side = setup.side === 'blue' ? 'blue' : 'red'
  return {
    preset: catalog.preset.id, side, name: side === 'red' ? 'The Red Army' : 'The Blue Army',
    infantry: 0, cavalry: 0, guns: 0,
  }
}

export function migrate(from, force, previous) {
  if (from.id !== 'little-wars' || from.documentSchema !== 1 || previous?.preset?.scale !== 2) {
    throw new Error('Unsupported Little Wars release.')
  }
  checkDocument(force)
  const changes = []
  for (const piece of catalog.pieces) {
    if (!force[piece.id]) continue
    const old = previous.pieces.find(p => p.id === piece.id)
    if (!old) throw new Error('Missing original piece profile.')
    if (piece.price !== old.price) {
      changes.push(piece.label + ' changed from ' + points(old.price) + ' to ' + points(piece.price) + ' pts each.')
    }
    if (piece.description !== old.description) changes.push(piece.label + ' profile changed.')
  }
  const oldTime = timeFor(force, previous.guidance)
  const newTime = timeFor(force, catalog.guidance)
  if (oldTime !== newTime) changes.push('Move time changed from ' + oldTime + ' to ' + newTime + '.')
  if (force.guns) {
    const old = previous.guidance, current = catalog.guidance
    if (old.crew !== current.crew) {
      changes.push('Soldiers needed per gun changed from ' + old.crew + ' to ' + current.crew + '.')
    }
    for (const [key, label] of [['infantryPerGun', 'infantry'], ['cavalryPerGun', 'cavalry']]) {
      const before = old[key].join('–'), after = current[key].join('–')
      if (before !== after) changes.push('Suggested ' + label + ' per gun changed from ' + before + ' to ' + after + '.')
    }
  }
  return { document: structuredClone(force), changes }
}

export function points(units) {
  if (units % 2 === 0) return String(units / 2)
  return (Math.floor(units / 2) || '') + '½'
}

export function quantity(n, noun) {
  return n + ' ' + noun + (n === 1 ? '' : 's')
}

export function timeFor(force, guidance) {
  const seconds = (force.infantry + force.cavalry) * guidance.secondsPerSoldier + force.guns * guidance.secondsPerGun
  const mins = Math.floor(seconds / 60)
  return (mins ? mins + 'm ' : '') + (seconds % 60) + 's'
}

function checkDocument(force) {
  const fields = ['preset', 'side', 'name', ...catalog.pieces.map(piece => piece.id)]
  if (!force || Array.isArray(force) || typeof force !== 'object' || force.preset !== catalog.preset.id ||
    !['blue', 'red'].includes(force.side) || Object.keys(force).some(key => !fields.includes(key))) {
    throw new Error('Expected a Little Wars force using the Fight to a Finish preset.')
  }
  if (typeof force.name !== 'string' || force.name.length > 80 || /\p{Cc}/u.test(force.name)) {
    throw new Error('The force name must be a single line up to 80 characters long.')
  }
  for (const { id, label } of catalog.pieces) {
    if (!Number.isInteger(force[id]) || force[id] < 0 || force[id] > countLimit) {
      throw new Error(label + ' needs a whole number from 0 to ' + countLimit + '.')
    }
  }
}

export function inspect(force) {
  checkDocument(force)
  const { infantry, cavalry, guns } = force
  const { preset: { target, scale }, pieces, guidance } = catalog
  const total = pieces.reduce((sum, piece) => sum + force[piece.id] * piece.price, 0)
  const count = infantry + cavalry + guns
  const findings = []
  const difference = total - target
  if (difference !== 0) {
    const excess = difference > 0
    const amount = Math.abs(difference)
    findings.push({
      code: excess ? 'force.over-target' : 'force.under-target',
      severity: excess ? 'error' : 'info', targets: ['force'],
      message: (excess ? 'Remove ' : 'Add ') + points(amount) + (amount === scale ? ' point' : ' points') +
        ' to reach ' + points(target) + '.',
      source: 'Little Wars, chapter III · Composition of Forces',
    })
  }
  if (guns * guidance.crew > infantry + cavalry) {
    findings.push({
      code: 'force.crew', severity: 'warning', targets: ['guns', 'infantry', 'cavalry'],
      message: 'Allow ' + guidance.crew + ' soldiers near each gun to move or fire it. You have enough for ' +
        quantity(Math.floor((infantry + cavalry) / guidance.crew), 'gun') + ' at once.',
      source: 'Little Wars, chapter III · Mobility of the Various Arms',
    })
  }
  const within = (n, [low, high]) => n >= low * guns && n <= high * guns
  if (count && (!within(infantry, guidance.infantryPerGun) || !within(cavalry, guidance.cavalryPerGun))) {
    findings.push({
      code: 'force.proportions', severity: 'info', targets: ['infantry', 'cavalry', 'guns'],
      message: 'Wells suggests about ' + guidance.infantryPerGun.join('–') + ' infantry and ' +
        guidance.cavalryPerGun.join('–') + ' cavalry per gun. Other mixes are allowed.',
      source: 'Little Wars, chapter III · Composition of Forces',
    })
  }
  return {
    status: difference === 0 ? 'valid' : difference < 0 ? 'incomplete' : 'invalid',
    summary: {
      name: force.name.trim() || 'Untitled force', count,
      description: infantry + ' foot, ' + cavalry + ' horse, ' + quantity(guns, 'gun'),
    },
    cost: { unit: 'pts', scale, known: total, total, target },
    findings,
  }
}
