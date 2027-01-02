# Writing a game module

Version 1 of the host API uses ordinary ES modules, JSON files, CSS and static assets. [The TypeScript definitions](index.ts) describe the public interface. A module may bundle its own framework or use DOM methods. The host never imports a game from source.

## Creating and maintaining a game repository

Start with the [walkthrough and planning prompt](docs/GETTING_STARTED.md). The host provides `npm run module:create` for new projects and `npm run module:check -- <directory>` for static review. [ALW Module Standard 1.13](docs/MODULE_STANDARD.md) describes development conventions separately from the API 1 contract below.

- [Host and game responsibilities](docs/ARCHITECTURE.md) · [Rules and data](docs/RULES_AND_DATA.md) · [Editor design](docs/DESIGN.md)
- [Porting an existing application](docs/PORTING.md) · [Testing](docs/TESTING.md) · [Release checklist](docs/RELEASING.md)
- [Shared instructions](templates/module/common/AGENTS.md) · [Planning template](templates/module/common/PLAN.md)

## Building a release

From the repository root, run `npm ci`, then use the local packer on a directory you trust.

```sh
node sdk/pack.mjs path/to/your-game dist/your-game.lwmod
```

`npm run pack:demo` runs the [sample tests](../modules/little-wars/rules.test.mjs) and builds [Little Wars](../modules/little-wars/manifest.json). For test archives with one text field, run `node tests/fixture.mjs`. It writes two versions into `.work/` with different colours and a migration example. Neither test archive ships.

The packer copies public files to a temporary directory, **executes** the rules and UI entry points in Node, checks the required exports and inspects a blank document and each example. Keep browser-only initialization inside `mount`. Run a game’s own assertions before packing. The installer on the Rust server only inspects the archive and metadata.

Treat every file in the source directory as public. The packer excludes the root README, test files ending in `.test.mjs` and `.git`. Keep build tools, tests with other extensions, secrets and source assets you do not want to publish outside this directory.

## The archive

The [manifest schema](manifest.schema.json) describes `manifest.json`. Use a short lowercase ID, a semantic package version and a positive integer document schema. Change the package version for **every** release, including style-only changes. The document schema changes when the document format changes. `hostApi` is `1`.

| Manifest field | Contents |
| --- | --- |
| `id`, `title`, `version` | Stable system identity, display name and immutable release version |
| `rules`, `ui` | Relative paths to the two `.mjs` entries |
| `catalog`, `styles` | Paths to JSON data and a CSS stylesheet |
| `labels` | `singular`, `plural` and `count` for the host controls |
| `examples` | Optional array of paths to native document JSON files |
| `epoch` | Optional unsigned 32-bit release sequence, default 0. Host 0.1.6 compares this first and semantic version second. For a numbering reset, increment it once and keep it on future releases and their history entries. Preserve earlier entries with their original epochs. Never reuse a version string. |
| `capabilities` | API 1 recognizes `print`, `settings`, `auto-migrate` and legacy `migrate`. Standard 1.13 requires `auto-migrate` in new modules. |

Use ordinary unencrypted files in a single-disk, comment-free ZIP. Omit directory entries. The SDK generates `checksums.json` at the root with a SHA-256 hex digest for each other file, including the manifest. The server pins each list to the digest of the complete archive. Preserve the exact archive for recovery.

| Limit | Value |
| --- | --- |
| Compressed and total expanded size | 24 MiB and 64 MiB |
| Entry count | 2,048 including the inventory |
| Individual file | 12 MiB, with 64 KiB for the manifest and 1 MiB for the inventory |
| Paths | At most 192 ASCII characters, using letters, digits, dots, hyphens, underscores and forward slashes |
| Asset types | `mjs`, `js`, `json`, `css`, `svg`, `png`, `jpg`, `jpeg`, `webp`, `avif`, `woff2` and `txt` |

Avoid leading or trailing dots, empty segments, Windows device names, links and paths differing only by case. Bundle dependencies. Use relative imports, relative CSS URLs and `session.asset(path)`. A reverse proxy may mount the host below a path prefix.

## Library artwork

The library looks for optional artwork in the newest enabled, available release. The host reads their paths from the verified inventory. No manifest fields are required. In a generated starter put these files in `src/assets/library/`.

- `assets/library/card.jpg` shows the game title over the background. Export a 750 × 508 JPEG. Leave the lower right clear for the live count. The host adds the frame and count using the manifest labels.
- `assets/library/banner.jpg` supplies a decorative illustration for the system page. Keep important details away from the edges to allow cropping.

- `assets/library/logo.png` supplies a transparent wordmark for the system heading starting in ALW 0.1.5 and mixed-system list rows starting in 0.1.11. Trim outer padding and check readability at 30 pixels high on both light and dark backgrounds. The manifest title supplies the accessible name and fallback text.

- ALW 0.1.14 displays optional `assets/library/list-logo.png` directly in a centered 144 × 30 pixel area. Supply a finished transparent image with all trim and framing included. An optional `assets/library/list-logo-dark.png` takes priority in dark mode. Without a list image the host uses `logo.png`, then the system name. Layout JSON from earlier releases is ignored.

List rows can display decorative SVG badges after the name. The host matches each part of the summary description separated by ` · ` to a filename under `assets/library/badges/`. For example, `Imperial Fists · Ultramarines` matches `imperial-fists.svg` and `ultramarines.svg` in that order. Matching lowercases names, removes apostrophes and replaces spaces with hyphens. Legacy legion artwork can also live in `legions/` or `assets/legions/`. The host omits trailing Loyalist and Traitor labels from list rows. Keep descriptions readable without images.

ALW 0.1.19 can show a second logo after the points on recent, all and game-specific lists. Return the game type's display title in `summary.subsystem` from inspection, including for older documents. It must be nonblank, free of control characters and at most 96 UTF-8 bytes. For example, `Field battle` selects `assets/library/subsystems/field-battle.png` in the list's pinned release. The host trims the title and uses the same filename conversion as badges. Supply a transparent PNG readable at 144 × 32 pixels. The title supplies the accessible name. Missing titles or images leave the logo out. Earlier clients ignore this field.

Missing or unreadable cards fall back to the manifest title over the banner or the generic frontispiece. The same generic art covers missing banners. Package changes require a new release version. Earlier hosts can ignore these assets. See [artwork notes](../docs/artwork.md#library-covers).

## Rules and summaries

Export `create(setup)` and `inspect(document)`. An optional `configure(catalog)` receives this release’s JSON catalog before either operation. Keep the catalog read-only. A fresh document must be a plain JSON object. It may be incomplete. Keep owner IDs, host roster IDs, release references, history and session state outside it.

Inspection runs after loading, importing, editing, undo and redo. It must produce the same result for the same selections. Throw an error for malformed or incompatible data. Return a [report](index.ts) for a well-formed document, even if it is incomplete or breaks a game rule. The statuses are `valid`, `incomplete`, `invalid` and `needs-review`. Use `error`, `warning` or `info` findings. Stable target IDs let the host call `focus`. See the [worked example](../PLAN.md#rules).

The library summary stores the name, optional description, accent, count, status and cost. Starting with ALW 0.1.9, an optional `summary.accent` string in `#RRGGBB` format colors list rows. Older hosts ignore this report field. Use integers divided by `scale`. Set `total` to `null` for an unknown total and keep the known subtotal in `known`. The host treats the summary as display data. Game legality never blocks a save.

The [report checker](inspect.ts) runs during packing and inside the editor. A malformed report leaves the last usable document intact. Names must fit in 512 UTF-8 bytes and descriptions in 2,048. Use a nonnegative 32-bit count, a positive 32-bit scale, safe integer amounts and a unit of at most 32 UTF-8 bytes. Each finding needs a code, severity and readable message. The [HTTP API](../docs/api.md#private-rosters) describes document limits.

## Editor lifecycle

1. Export `mount(root, session)`. Render inside the supplied element. It lives in a shadow root alongside the release stylesheet. Read `session.snapshot` for the initial document, report, theme, local settings and save status. Read `session.catalog` for static data.
2. Send a complete replacement JSON object through `session.change(next)`. Let the shell handle history, autosave, conflicts, recovery and the save indicator. Store view-only preferences through `session.setSettings(next)`. These are local to this browser, account and release.
3. Return `update(snapshot)` and `dispose()`. An optional `focus(target)` can select a field for a finding. Preserve focus during updates. Release event listeners, timers, temporary URLs and any framework root on disposal.
4. Use `:host([data-theme="dark"])` and inherited CSS custom properties if helpful. The shell supplies `--serif`, `--sans`, `--ink`, `--muted`, `--paper`, `--paper-raised`, `--paper-low`, `--rule`, `--accent` and `--focus`. For `print`, define a print stylesheet that works from any view. The host provides the Print action.

Shadow DOM prevents accidental style leaks. Trusted code still runs in the application’s origin. Never render roster strings as HTML or interpret a backup as a package. Review dependencies before sharing an archive with an administrator.

## Configurable printing

For the host print dialog, declare the existing `print` capability and export `printing` from the UI entry alongside `mount`. Keep the editor's print stylesheet for older hosts and native browser commands. Releases with only the capability continue directly to browser printing. Releases without it get a text summary.

```js
export const printing = {
  layouts: [{ id: 'full', title: 'Full roster' }, { id: 'compact', title: 'Compact' }],
  options: [
    { id: 'notes', title: 'Include notes', type: 'checkbox', default: false, layouts: ['full'] },
    { id: 'order', title: 'Order', type: 'select', default: 'roster',
      choices: [{ id: 'roster', title: 'Roster order' }, { id: 'name', title: 'By name' }] },
  ],
  render(root, snapshot, settings, { asset, catalog, signal }) {
    const title = root.ownerDocument.createElement('h1')
    title.textContent = snapshot.report.summary.name
    root.append(title)
    // Render selections from snapshot.document using settings.layout and settings.options.
  },
}
```

See [Printing and PrintSettings](index.ts). Declare at least one layout. The first is the default. Use unique lowercase ASCII letters and digits with optional interior hyphens for IDs within each list. Titles must be nonblank. A select needs choices and a default choice ID. Omit `layouts` to show an option everywhere. Only visible option values reach the renderer. Preferences are local to the browser, account, game ID and layout. Keep IDs stable across releases.

Render static content in the supplied document. The host loads the release stylesheet and provides a snapshot copy, a read-only catalog, the asset resolver and a cancellation signal. Return a promise for asynchronous work and stop when aborted. Do not mount the editor or change the roster. Use text nodes for user content. Ensure the chosen layout includes only information intended for its audience.

Style `main[data-alw-print="full"]` and similar selectors outside media queries for both the continuous preview and final output. The root also has `data-colour`. The host provides `--alw-print-width` and `--alw-print-height` (usable area), `--alw-print-size` (base font size) and `--alw-print-spacing` (unitless multiplier). Use relative sizes and leave page dimensions and margins to the host. The browser handles final pagination. Test long lists, both orientations, grayscale and ink-saving mode.

## Shared print styles

The host loads [print.css](print.css) in the isolated preview and print document. Use these optional classes on semantic elements. The host supplies the CSS, so a module does not need to package or import it. Unlayered module rules override the helpers. Scope editor-only resets to avoid overriding the print sheet.

| Class | Use |
| --- | --- |
| `alw-print-header` | Group the title and metadata with the first content block. Put the list name in an h1. |
| `alw-print-meta` | Wrap short labels, totals and other metadata across a row. |
| `alw-print-section` | Space a section and keep an h2 or h3 with its content. |
| `alw-print-table` | Format a full-width table with repeating thead and rows that prefer to stay together. |
| `alw-print-number` | Align a numeric th or td to the end of its column. |
| `alw-print-card` | Frame a short block such as a unit profile and keep it together where possible. |
| `alw-print-keep` | Discourage splitting a short block without adding decoration. |
| `alw-print-break` | Start a new printed page before a block. The continuous preview shows a dashed divider. |

Long blocks can still split. Apply keep rules to individual entries, leaving long tables and whole rosters free to span pages. See [Little Wars](../modules/little-wars/ui/printing.mjs) for an illustrated sheet and a compact alternative. The [starter](templates/module/starter/src/ui.mjs) shows the minimum renderer and the fallback for hosts without these helpers.

## Editor theme

Starting in ALW 0.1.22, the host resolves these optional CSS properties on the document root. They inherit through the shadow boundary even if the game defines local names like `--accent`. The original unprefixed properties and light/dark snapshot remain available. No manifest change is needed.

| Role | CSS variables |
| --- | --- |
| Page, panels and borders | --alw-paper, --alw-paper-raised, --alw-paper-low, --alw-rule, --alw-shadow |
| Text and typography | --alw-ink, --alw-muted, --alw-serif, --alw-sans |
| Controls | --alw-accent, --alw-accent-hover, --alw-on-accent, --alw-accent-ink, --alw-focus |
| Feedback | --alw-good, --alw-warning, --alw-danger |
| Decoration | --alw-brass, --alw-binding, --alw-grain, --alw-parchment |

Use accent-ink for text and pair accent fills with on-accent. Use serif for headings and names, sans for data and controls. Apply parchment as a background image over paper on the main screen, or grain alone on smaller surfaces. Keep artwork and print sheets clear. Provide CSS fallbacks for older hosts. Theme previews update through inheritance without remounting the editor or modifying documents.

```css
:host { --surface: var(--alw-paper-raised, var(--paper-raised)); }
@media screen {
  .editor { background: var(--alw-parchment, none) var(--alw-paper, var(--paper)); }
}
```

## Subsystems

On ALW 0.1.17 and later, a rules entry can export a nonempty array named `subsystems`. The library displays the choices in order after the game is known and before creating a new list. Cancel creates nothing. Omit the export for direct creation. Opening, copying and importing go straight to the saved document.

```js
export const subsystems = [
  { id: 'field', title: 'Field battle', card: 'assets/field.jpg' },
  { id: 'siege', title: 'Siege' }
]

export function create({ subsystem = 'field' } = {}) {
  return { name: '', mode: subsystem }
}
```

Use unique lowercase alphanumeric IDs with optional interior hyphens and nonblank titles. An optional release-relative card (JPEG, PNG, WebP, AVIF or SVG) includes the title in the image at the library aspect ratio of 750 × 508. The title supplies the accessible name and fallback. Keep a default for `create({})` on older hosts. The packer inspects each choice and the default. The module persists the selection in its own format and enforces the rules. No manifest field, server or database change is needed.

## Upgrades and recovery

The host enables new releases on installation. New lists use the newest enabled, available release. Host 0.1.4 updates all saved lists during installation of the latest release with `auto-migrate`, including archived lists. Use a different system ID for a new edition. Cross-edition conversion is outside this contract.

### Version history

New packages include `history` in the manifest, an array of `{version, notes}` objects covering the current release and all earlier versions in this edition. Use unique semantic versions and nonblank plain text up to 4,096 characters per entry. The manifest still has a 64 KiB limit. The host keeps notes after removing obsolete package files. Old packages without notes remain readable.

### Implementing automatic migration

Export `migrate(fromRelease, document, previousCatalog)` from the destination rules. The host configures those rules with the **new** catalog and passes a copy of the **old** catalog as the third argument. Check the source system ID, version and document schema. Convert directly from any supported earlier release, even when intermediate packages are absent. You can compose conversion steps inside the module. A schema match by itself says nothing about game balance.

Return `{ document, changes }`. The document must be a complete plain JSON object preserving every selection, quantity, note, override and relationship. Keep discontinued entries identifiable and editable. Never remove or substitute an illegal choice to make a list legal. Return an `invalid` inspection with targeted errors for known violations and `needs-review` when a decision is unresolved. Keep unknown costs out of the known subtotal and set the total to null. Throw before returning if conversion would lose data.

Both the document and change messages must contain only plain JSON data. Use finite numbers, dense arrays and objects with enumerable data properties. The host rejects getters, custom serialization hooks, class instances, cycles and values that JSON would drop or silently replace.

Use `changes: []` when the update has no effect on this list. Otherwise provide short, nonblank player-facing messages about affected selections, including profile or rule changes and offsetting price changes. Omit package-wide notes, artwork and unrelated units. The host compares old and new totals, counts, verdicts and findings by code, severity and targets. It ignores wording changes. Explicitly report changed rule parameters even when a warning keeps the same code and targets, as [Little Wars](../modules/little-wars/rules.mjs) does for gun crews. The [update report](../docs/api.md#automatic-list-updates) includes up to 50 lines.

Keep the rules entry point independent of the editor and browser. Each list runs in a separate QuickJS process with verified local ES modules, JSON cloning, UTF-8 encoding and URL validation. There is no DOM, storage, network, Node or filesystem API. Each runtime has 128 MiB and a five-second execution budget. The process has a 15-second deadline. A disabled source supplies only its catalog and saved summary. Test the actual package against the host before release.

The host rechecks the list revision before saving. A conflict, invalid output or worker failure keeps the list and original release available for retry. Keep the original archive for backup imports. Owners can download the JSON or confirm permanent deletion from the library. The [support baseline](docs/TESTING.md#historical-lists) controls development checks only.

A successful update is final, with no opt-out, confirmation or separate snapshot. Only affected lists show a dialog. Unread reports survive interrupted opens until the browser acknowledges display. Revision history keeps the report for the normal retention period. Test [historical lists](docs/TESTING.md#historical-lists) from every earlier supported release before publishing. Identical cases may share one fixture through explicit version groups in `tests/migration-fixtures.json`. The SDK still checks each original archive independently.

### Older packages

The original `migrate` flag permits only the existing preview and confirmed copy. That contract allowed lossy conversions. Only declare `auto-migrate` after meeting the preservation requirements. Upgrade older hosts that reject this flag before installing the package. Earlier packages remain usable without republishing them.

When execution is disabled or files are missing, players can still inspect the raw saved JSON and download it. Reinstall the exact archive and enable the release before importing a [JSON backup](backup.schema.json), updating or editing the list again.
