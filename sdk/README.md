# Writing a game module

Version 1 of the host API uses ordinary ES modules, JSON files, CSS and static assets. [The TypeScript definitions](index.ts) describe the public interface. A module may bundle its own framework or use DOM methods. The host never imports a game from source.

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
| `capabilities` | Optional `print`, `settings` and `migrate` flags |

Use ordinary unencrypted files in a single-disk, comment-free ZIP. Omit directory entries. The SDK generates `checksums.json` at the root with a SHA-256 hex digest for each other file, including the manifest. The server pins each list to the digest of the complete archive. Preserve the exact archive for recovery.

| Limit | Value |
| --- | --- |
| Compressed and total expanded size | 24 MiB and 64 MiB |
| Entry count | 2,048 including the inventory |
| Individual file | 12 MiB, with 64 KiB for the manifest and 1 MiB for the inventory |
| Paths | At most 192 ASCII characters, using letters, digits, dots, hyphens, underscores and forward slashes |
| Asset types | `mjs`, `js`, `json`, `css`, `svg`, `png`, `jpg`, `jpeg`, `webp`, `avif`, `woff2` and `txt` |

Avoid leading or trailing dots, empty segments, Windows device names, links and paths differing only by case. Bundle dependencies. Use relative imports, relative CSS URLs and `session.asset(path)`. A reverse proxy may mount the host below a path prefix.

## Rules and summaries

Export `create(setup)` and `inspect(document)`. An optional `configure(catalog)` receives this release’s JSON catalog before either operation. Keep the catalog read-only. A fresh document must be a plain JSON object. It may be incomplete. Keep owner IDs, host roster IDs, release references, history and session state outside it.

Inspection runs after loading, importing, editing, undo and redo. It must produce the same result for the same selections. Throw an error for malformed or incompatible data. Return a [report](index.ts) for a well-formed document, even if it is incomplete or breaks a game rule. The statuses are `valid`, `incomplete`, `invalid` and `needs-review`. Use `error`, `warning` or `info` findings. Stable target IDs let the host call `focus`. See the [worked example](../PLAN.md#rules).

Only the name, optional description, count, status and cost go into the library summary. Use integers divided by `scale`. Set `total` to `null` for an unknown total and keep the known subtotal in `known`. The host treats the summary as display data. Game legality never blocks a save.

The [report checker](inspect.ts) runs during packing and inside the editor. A malformed report leaves the last usable document intact. Names must fit in 512 UTF-8 bytes and descriptions in 2,048. Use a nonnegative 32-bit count, a positive 32-bit scale, safe integer amounts and a unit of at most 32 UTF-8 bytes. Each finding needs a code, severity and readable message. The [HTTP API](../docs/api.md#private-rosters) describes document limits.

## Editor lifecycle

1. Export `mount(root, session)`. Render inside the supplied element. It lives in a shadow root alongside the release stylesheet. Read `session.snapshot` for the initial document, report, theme, local settings and save status. Read `session.catalog` for static data.
2. Send a complete replacement JSON object through `session.change(next)`. Let the shell handle history, autosave, conflicts, recovery and the save indicator. Store view-only preferences through `session.setSettings(next)`. These are local to this browser, account and release.
3. Return `update(snapshot)` and `dispose()`. An optional `focus(target)` can select a field for a finding. Preserve focus during updates. Release event listeners, timers, temporary URLs and any framework root on disposal.
4. Use `:host([data-theme="dark"])` and inherited CSS custom properties if helpful. The shell supplies `--serif`, `--sans`, `--ink`, `--muted`, `--paper`, `--paper-raised`, `--paper-low`, `--rule`, `--accent` and `--focus`. For `print`, define a print stylesheet that works from any view. The host provides the Print action.

Shadow DOM prevents accidental style leaks. Trusted code still runs in the application’s origin. Never render roster strings as HTML or interpret a backup as a package. Review dependencies before sharing an archive with an administrator.

## Upgrades and recovery

New lists use the default release. An enabled older release continues to open pinned lists and their [JSON backups](backup.schema.json). To offer upgrades, the new default can advertise `migrate` and export `migrate(fromRelease, document)`. Return a separate candidate document and a string array of changes. The host inspects the result, displays a preview and creates a copy only on confirmation. Native importers and legacy formats are deferred.

When execution is disabled or files are missing, players can still inspect the raw saved JSON and download it. Reinstall the exact archive and enable the release before importing the file or editing the list again.
