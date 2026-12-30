import { countLimit, points } from '../rules.mjs'

const flag = '<svg viewBox="0 0 40 36" aria-hidden="true"><path fill="currentColor" d="M2 6c13-9 21 8 36-1l-6 11 6 9c-16 9-23-8-36 1z"/><path fill="#fffaeb" d="m15.1 8.2 2.3 5.4 5.9.7-4.5 3.8 1.3 5.7-5-3-5.1 3 1.4-5.7-4.6-3.8 5.9-.7z"/></svg>'
const edit = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 5l5 5M3 21l1-5L17 3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20z"/></svg>'
const openSheet = '<button class="open-sheet" data-action="muster">View muster sheet <span aria-hidden="true">→</span></button>'

function stepper(piece) {
  return '<div class="stepper" data-piece="' + piece.id + '">' +
    '<button aria-label="Remove ' + piece.label.toLowerCase() + '" data-step="-1">−</button>' +
    '<input aria-label="' + piece.label + ' quantity" type="text" role="spinbutton" inputmode="numeric" pattern="[0-9]+" ' +
    'aria-valuemin="0" aria-valuemax="' + countLimit + '" autocomplete="off">' +
    '<button aria-label="Add ' + piece.label.toLowerCase() + '" data-step="1">+</button></div>'
}

// Template values come from the installed author's catalog. Roster text is
// always assigned via textContent or input.value in the controller.
function ledgerRow(piece) {
  return '<div class="entry" data-row="' + piece.id + '">' +
    '<div class="figure"><img data-image="' + piece.id + '" alt="">' +
    '<div><h2>' + piece.label + '</h2><em>' + piece.description + '</em></div></div>' +
    '<span class="each">' + points(piece.price) + (piece.price === 2 ? ' pt' : ' pts') + '</span>' +
    stepper(piece) + '<span class="subtotal" data-subtotal="' + piece.id + '"></span></div>'
}

function regiment(piece, i) {
  return '<section class="regiment ' + piece.id + '"><div class="regiment-heading">' +
    '<h2 class="kicker">0' + (i + 1) + ' / ' + piece.label + '</h2>' +
    '<strong data-size="' + piece.id + '"></strong><em data-ranks="' + piece.id + '"></em>' +
    stepper(piece) + '</div><div class="ranks" data-ranks-for="' + piece.id + '" aria-hidden="true"></div></section>'
}

function printRow(piece) {
  return '<tr><th scope="row">' + piece.label + '</th><td data-number="' + piece.id + '"></td><td>' +
    points(piece.price) + (piece.price === 2 ? ' pt' : ' pts') + '</td><td data-subtotal="' + piece.id + '"></td></tr>'
}

export function template(catalog) {
  const { pieces, preset } = catalog
  const scenario = preset.title + ' · ' + points(preset.target) + '-point selection'
  return [
    '<section class="workbench">',
    '<header class="force-heading"><div class="identity"><div class="name-line">',
    '<button class="standard" data-action="side">' + flag + '</button>',
    '<label class="editable"><input type="text" class="name" aria-label="Force name" maxlength="80" autocomplete="off" placeholder="Untitled force">' + edit + '</label>',
    '</div><p class="subtitle">' + scenario + '</p></div>',
    '<div class="modes" role="group" aria-label="Force layout">',
    '<button data-action="ledger">Ledger</button><button data-action="parade">Parade ground</button></div></header>',
    '<p class="input-error" role="alert" hidden></p>',
    '<div class="ledger"><section aria-label="Troop ledger"><div class="columns kicker" aria-hidden="true">',
    '<span>Troop type</span><span>Each</span><span>Quantity</span><span>Points</span></div>',
    pieces.map(ledgerRow).join(''),
    '<div class="advice"></div></section>',
    '<aside class="totals"><h2 class="kicker">Force summary</h2>',
    '<div class="points" aria-live="polite"><strong data-total></strong> / ' + points(preset.target) + ' pts</div>',
    '<div class="meter"><div></div></div><p class="status" data-status></p>',
    '<dl><div><dt>Soldiers</dt><dd data-soldiers></dd></div>',
    '<div><dt>Guns</dt><dd data-number="guns"></dd></div>',
    '<div><dt>Total pieces</dt><dd data-count></dd></div>',
    '<div class="clock"><dt>Suggested move time</dt><dd data-time></dd></div></dl>',
    openSheet + '</aside></div>',
    '<div class="parade" hidden><div class="formations">' + pieces.map(regiment).join('') + '</div>',
    '<footer class="parade-summary"><p data-strength></p><div><strong data-total></strong> / ' + points(preset.target) + ' pts</div>',
    openSheet + '</footer><p class="status" data-status></p><div class="advice"></div></div>',
    '<details class="rules"><summary>Scenario rules and source</summary>',
    '<p>This preset uses one of the force selection methods in <em>Little Wars</em>. Spend exactly ' + points(preset.target) +
      ' points. Incomplete and over-budget forces can be saved.</p>',
    '<p>Each gun needs ' + catalog.guidance.crew + ' soldiers nearby to move or fire. The move estimate allows ' +
      catalog.guidance.secondsPerSoldier + ' seconds per soldier, plus ' + catalog.guidance.secondsPerGun + ' seconds per gun.</p>',
    '<a href="' + catalog.source + '" target="_blank" rel="noopener noreferrer">H. G. Wells, Little Wars · Chapter III ↗</a></details>',
    '</section>',
    '<section class="muster" aria-label="Muster sheet" hidden>',
    '<button class="return" data-action="return">← Back to editor</button>',
    '<article class="sheet">',
    '<header class="kicker"><span>Little Wars</span><span>Muster sheet</span></header>',
    '<div class="group">' + pieces.map(p => '<img data-image="' + p.id + '" alt="">').join('') + '</div>',
    '<h1 class="sheet-name"></h1><p class="subtitle">' + scenario + '</p>',
    '<table><thead><tr class="kicker"><th>Arm</th><th>Number</th><th>Each</th><th>Points</th></tr></thead>',
    '<tbody>' + pieces.map(printRow).join('') + '</tbody></table>',
    '<div class="sheet-total"><span>Total strength</span><strong><span data-total></span> points</strong></div>',
    '<div class="strength"><em data-strength></em><span data-status></span></div>',
    '<div class="sheet-time"><span>Suggested move time</span><span data-time></span></div>',
    '<footer>H. G. Wells · Little Wars · Chapter III</footer></article></section>',
  ].join('')
}
