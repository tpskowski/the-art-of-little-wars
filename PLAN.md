# The Art of Little Wars

## Delivery order

**Implementation status.** Steps 1–6 are implemented. The [host and demo](README.md#try-the-demo) use the same Rust binary and React client. The standard build runs without a game directory. Little Wars is the only playable module in this repository. See [verification](docs/verification.md) for repeatable checks.

| Step | Build | Demonstrate before moving on |
| --- | --- | --- |
| 1. Start an empty host | Rust workspace with Axum and SQLite migrations, React and TypeScript shell, development startup, production asset serving and a health check. | A clean data directory boots to a useful “No game systems installed” screen. Restarting preserves the database. Neither build depends on a game directory. |
| 2. Add accounts | First administrator setup, player account creation, sign-in, sign-out, session expiry and role checks. Add a private library and an administration page. | An administrator can create a player. A player can sign in and see their library. A direct request to an administrator endpoint from a player account is denied. |
| 3. Install and load a package | Define the minimal [module interface](#what-a-module-implements), package checker and test packer. Add administrator file and URL installs, updates, enable and disable controls. Serve the registry and release assets. Load the selected editor in the browser. | Without rebuilding, install a test archive, open it, change its styling and switch back to the library. Player uploads are denied. A malformed archive leaves the previous release intact. |
| 4. Save one document end to end | Create, list, open and update private documents. Pin each to a release. Add a browser save queue, revision checks and visible save status. | Edit a test document, restart the server and reopen it from another session. A second account cannot read, modify or export it. Two tabs cannot silently overwrite one another. |
| 5. Handle failures and everyday use | Add undo/redo, duplicate, archive/restore, revision recovery, JSON backup and restore, local draft recovery and retry. Exercise module upgrades and missing releases. | Recover a disconnected edit, restore a backup as a copy and download a list whose module is disabled. Installing a newer release leaves existing documents pinned. |
| 6. Integrate Little Wars | Use the [sample handoff](docs/little-wars-handoff.md) to package the rules, catalog, editor and examples. Install via the same administrator workflow, then include that package in the demo distribution. | Open the sample, check the reference totals, save an over-budget force, reopen, correct, print and export it. No host source changes are needed to install the package. |

**First working version.** On a fresh installation, set up an administrator, create a player and sign in to an empty library. The account and session tests run on a temporary database.

### How to test without the sample

Generate a temporary archive in the test suite. Give it a single text field, a canned inspection result and a scoped stylesheet. A second version of the same fixture changes the style. Use the real upload, registry, browser loading and save paths so the tests catch packaging and integration errors. There are no units, rules or playable systems in the fixture. Never ship it or prepopulate the registry with it.

Run `npm test` for the host checks and `npm run test:demo` for the sample. The [SDK guide](sdk/README.md) explains how to build the test archives for an interactive check.

**Deferred beyond the sample.** Other game systems and their importers, public module distribution, a generic editor designer, full offline startup and live collaboration. Keep the [original research](#reference-only) for future decisions.

## Architecture

Build a Rust application that hosts a web client and a library of saved rosters. Install each game as a versioned package containing its own rules, data and editor. **A new game should appear after installation without changing or rebuilding either the Rust server or the web client.**

Ship H. G. Wells's *Little Wars* through the same installation path. Reserve `modules/little-wars/` for the sample. The browser and server builds must work if that directory is absent.

| Part | Responsibilities |
| --- | --- |
| Rust server | Serve the client, manage accounts and sessions, install game packages, authorize access and store rosters and revisions. Start with Axum, Tokio, Serde, SQLx and SQLite. |
| React + TypeScript client | System picker, routes, library, theme, module loading, rules feedback, draft recovery, undo/redo, save queue, conflicts, imports and downloads. Keep Vite for building the shell. |
| Game module | Roster structure, catalog, costs, legality, available choices, editing interactions, terminology, artwork, settings, print layout, examples, migrations and legacy file formats. |

The shared unit is **a versioned document with a library summary**. A game can represent a force as three counts, a hierarchy of slots, or a graph of ships and squadrons. The module interprets those relationships in the editor and the isolated update worker.

### Client and server

![The browser loads the selected release, checks game rules locally and sends the roster to Rust for storage.](docs/diagrams/roster-flow.svg)

Install the module once on the server. The browser loads the editor and rules for the roster's exact release. Adding a cavalry figure to a 150-point force immediately shows 151½ in the browser. Autosave sends the selections and a small summary. The server checks the request format, access and revision, stores the over-budget draft and returns its new revision.

### Accounts and administration

![The Rust API routes requests to account, roster and game handlers with SQLite and on-disk module storage.](docs/diagrams/server-architecture.svg)

The shared deployment uses player and administrator roles. Every signed-in player can select an enabled game and maintain a private library. Administrator accounts can also install trusted packages, check for updates and disable releases for the server. Installing a system does not grant access to another player's lists. The [README](README.md#inside-the-rust-server) covers the main flows.

## Repository and installation

Source tree

```text
server/                 Rust HTTP API, accounts, persistence and module management
client/                 React application shell and shared controls
sdk/                    Versioned manifest, JSON schemas, TypeScript types and test tools
modules/little-wars/    Demo source, rules, visual theme, examples and fixtures
tests/                  Host contract, recovery and end-to-end scenarios
```

Installed packages and the database live in a configurable data directory outside the source tree. The host build should fail if it starts importing any game source, including the demo. Support a clean installation with no modules. Once the sample is ready, the demo distribution can install the separately built archive on first run through the same installer.

Keep the initial SDK local. It needs a manifest definition, browser types, a packer that generates the file inventory and checks that a module can be loaded in isolation. Publishing it can wait.

### One package per release

Example `manifest.json` in a `.lwmod` archive

```json
{
  "id": "little-wars",
  "title": "Little Wars",
  "version": "1.0.0",
  "hostApi": 1,
  "documentSchema": 1,
  "rules": "rules.mjs",
  "catalog": "catalog.json",
  "ui": "ui/index.mjs",
  "styles": "ui/theme.css",
  "labels": { "singular": "force", "plural": "forces", "count": "pieces" },
  "examples": ["examples/balanced.json"],
  "capabilities": ["print"]
}
```

For the first implementation, use a ZIP archive with the `.lwmod` extension. Put `manifest.json` and `checksums.json` at the root. The latter maps each other file's relative path to its SHA-256 digest. The packer generates this inventory. The server checks the inventory and records a digest of the archive for immutable asset URLs.

Keep the host API version, package version and document schema distinct. Use relative asset URLs so a deployment under a subdirectory works.

1. **Install.** An administrator uploads a trusted `.lwmod` archive or supplies its direct HTTPS URL. Check the administrator role before staging files. Bound archive and extracted sizes, reject escaping paths, links and duplicate entries, verify the inventory against the package and check API compatibility. Run example assertions in the module's own build pipeline. Only the isolated conversion worker executes game rules during installation. A checksum alone does not establish who authored a package.
2. **Activate.** Publish the validated directory and register its files in SQLite. Expose the release only when the files and registry record are ready. Once the administrator enables a release for new lists, `GET /api/v1/systems` returns its labels, capabilities and asset URLs. The browser dynamically imports the selected editor. Serve only declared public files.
3. **Update.** Install versions side by side. Reject different bytes under an existing ID and version. New lists use the newest enabled, available version. The host [updates saved lists](#automatic-list-updates) for compatible releases.
4. **Disable or remove.** Disable a release to block creation and editor access for that version. Block routine removal of referenced releases. If code is missing or disabled, keep the last saved summary, raw document and backup download available. Label cached results as historical. Never silently recalculate against the newest version.

**Trust model for v1.** Installation is a server administration action. Roster uploads are data only and can never install code. The browser editor runs with the application's privileges, so only trusted authors can supply UI code. Scoped styling prevents accidental visual conflicts but provides no security isolation. If ordinary users need to install arbitrary packages, design an isolated editor with a restricted message API before enabling that workflow.

## What a module implements

### Rules

For the first sample, support `create`, `inspect` and the editor lifecycle below. The remaining operations are extension points for later work. All game operations run in the browser. Load the catalog from the roster's exact release. Keep parsing and evaluation deterministic. Generate instance IDs when creating or editing documents, never during inspection.

| Operation | Contract |
| --- | --- |
| `create(setup)` | Return a starting document, possibly incomplete. |
| `inspect(document)` | Check structure and identities, calculate costs, evaluate the full roster and return a summary and findings. A structural failure is distinct from a playable-list violation. |
| `choices(document, context)` | Optional. Return available, conditional and blocked options with explanations for pickers. The browser checks the whole roster after each edit. |
| `importLegacy(format, data)` and `exportLegacy(format, document)` | Optional. Convert native files and report information that would be lost. The browser handles preview and download. |
| `migrate(fromRelease, document, previousCatalog)` | Required for new modules. Preserve all selections and explain effects specific to this list, including changed profiles. The destination release inspects the result. |

Example report for one extra cavalry figure in the demo

```json
{
  "status": "invalid",
  "summary": { "name": "Red force", "count": 104, "description": "60 foot, 41 horse, 3 guns" },
  "cost": { "unit": "pts", "scale": 2, "known": 303, "total": 303, "target": 300 },
  "findings": [{
    "code": "force.over-target",
    "severity": "error",
    "targets": ["force"],
    "message": "Remove 1½ points to reach 150."
  }]
}
```

Amounts are integers divided by the declared scale. The UI displays 151½ of 150. Cost is optional. An unknown total is `null` with a known subtotal. Use `valid`, `incomplete`, `invalid` and `needs-review` for evaluated documents. Keep advisory notes visible without failing a list. Findings can carry several stable target IDs and source references so clicking an issue can focus the relevant control. An incompatible release or failed evaluation gets a separate host state with no fresh verdict.

Only the small library summary needs to cross the network with the document. Derive plain JSON fields for the list name, description, count and optional cost or status. The server treats these fields as display data. Recompute them in the browser when the roster opens.

### Visual customization

A browser bundle exports `mount(root, session)` and returns an object with `update(snapshot)`, `dispose()` and an optional `focus(target)`. This accepts both a React root and a DOM controller. Keep React components and hooks inside their own bundle.

| Extension | Examples |
| --- | --- |
| Appearance | Scoped CSS variables, fonts, icons, illustrations, faction colors and print styles. The shell supplies light/dark mode and accessible defaults. |
| Library and navigation | Nouns, count label, optional thumbnail references, examples, settings and editor toolbar actions. A layout picker exists only for games that supply one. |
| Editor | Use SDK controls for quantities, totals and issues, or own the whole editor area, including dialogs, shortcuts, responsive layout and printing. |

The editor receives the document, local validation report, save status, theme, settings and an asset resolver. It sends new snapshots through `session.change(document)`. The shell owns saves, undo/redo and the visible save indicator. Unmount the previous UI and remove its listeners and styles on a switch. Keep its draft and pending writes alive. A failed editor load must leave the library and recovery download usable.

## Saving and moving lists

After initial setup, require sign-in to use the library or administer modules. Derive the owner and role from the session and enforce ownership on each read, write, import, revision and export. Keep local recovery drafts separate by account. Signing out ends the session and removes the previous account's lists from view.

Use five main tables. Store the native document once per revision and keep catalogs once per release.

- `accounts` records the player identity and role.
- `sessions` associates a sign-in with an account and its expiry.
- `releases` records system ID, version, digest, manifest, path, enabled state and install source.
- `rosters` records host ID, owner, release reference, current revision, archive state, timestamp and indexed summary for the library.
- `revisions` records roster ID, revision number, document schema, native JSON, client-provided summary and optional system update report. Preserve the last ten prior revisions. Restore edits under the current rules as a new revision. The host ID is independent of any IDs embedded in imported files.

### Automatic list updates

Treat each edition as a separate game system with its own ID. Adding an edition is manual. Cross-edition conversion is out of scope.

1. Preview the package and count every eligible list, including archived lists, across accounts. Report aggregate progress to the administrator. Never send private list contents to another account.
2. When installing a newer enabled release with `auto-migrate`, run the verified rules for each list in an isolated process. Convert straight from its stored release. Preserve all selections and mark illegal lists invalid. Use optimistic revision checks. A failed list stays on its source release.
3. Record the original version permanently, advance one revision and keep the archive state. Keep nonempty reports unread until displayed. On the next active open, show all outstanding reports in one dialog with a link to the system version history. Unaffected lists open quietly.
4. Remove superseded releases without remaining references. Keep version identities and published release notes independently of installed files. Reinstalling the current enabled package retries outstanding work. Never downgrade or cross edition boundaries.

### One edit from click to commit

1. Open `/{systemId}?list={id}`. `GET /api/v1/rosters/{id}` returns the document, exact release, summary and revision ETag. Check for an automatic list update before starting the editor and save queue. Choose the newest enabled, available version when creating a list.
2. The editor emits a new snapshot. Update the UI and run the local calculation immediately. Store an unsynced draft with its base revision in IndexedDB. Coalesce typing and serialize saves per roster. A newer draft must survive an older response.
3. Send the complete selection document and library summary via `PUT /api/v1/rosters/{id}` with `If-Match: "7"`. The server checks the account, roster ownership, release availability, payload size and shared JSON fields. The stored record determines the release. A normal edit cannot change it.
4. Reject an invalid request envelope with `422`. The module handles game-specific structure and legality in the browser. In one transaction compare the expected revision, append history and update the library summary. Return the new revision and ETag. Only mark the matching draft saved.
5. On a stale revision return [HTTP 412](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/If-Match). Keep the local draft and offer reload, save as copy or export. On network failure retain the draft and offer retry. Other lists continue saving.

Start with a single-document JSON backup including the release reference, document schema and native selections. Reload through the pinned module for validation and import as a new copy. Preserve raw downloads when the release is unavailable. Archive, restore and revision recovery use the same conflict checks as editing. Tolerate lost connections during an open session. Full offline reopening can wait.

## Little Wars demo

Use the 150-point force selection variant from H. G. Wells's [*Little Wars*, chapter III, “Composition of Forces”](https://www.gutenberg.org/files/3691/3691-h/3691-h.htm). Wells describes several ways to choose forces. Label this one as a scenario preset. Infantry costs 1, cavalry 1½ and a gun 10. His suggested proportions are guidance.

The [sample handoff](docs/little-wars-handoff.md) lists the expected results and editor interface. The [implemented module](modules/little-wars/README.md) supplies the ledger, parade ground and printable muster sheet.

## Reference only

The notes below record the original static-site review. None of these builders, data files, importers or tests are dependencies of the Little Wars milestone.

I inspected the sibling checkout `../muster-imperialis` at `8cdfd8d` on `codex/three-game-roster-builders`. It matches the requested three builders. I opened examples in all three editors and ran their calculators separately from the UI. Paths in this section are relative to that checkout.

| Existing code | What to carry forward |
| --- | --- |
| `app/main.tsx`, `app/systems.ts`, `app/ArmyLibrary.tsx`, `app/GameSettings.tsx` | Preserve lazy loading, per-system destinations, shared theme and library. Replace the hard-coded system IDs, paths, army/fleet labels, count columns, layout picker and tracker settings with discovery and module contributions. |
| `domain/engine-v15.ts`, `domain/editor.ts`, `app/FormationChart.tsx` | Legions Imperialis uses `calculateArmyV17`, a pinned catalog, separate eligibility checks, shared slots, mutually exclusive branches, transports and fixed-price packages. Its Ledger, Chart and Columns views all edit one document. |
| `horus-heresy/index.d.ts`, `horus-heresy/src/rules.js`, `app/horus-heresy/HeresyApp.tsx` | Horus Heresy already mounts a standalone DOM editor inside React and emits snapshots. Keep the role grids, model-level choices and pooled allowances. Unsupported choices can leave the total unknown while retaining a known subtotal. |
| `battlefleet-gothic/engine.ts`, `otherRules.ts` and `Builder.tsx` in that folder | Gothic needs ship artwork, a side inspector, squadron membership, options and fleet-wide limits. The six-ship example has four slots. Counting rows would give the wrong library summary. |
| `storage/session.ts`, `app/horus-heresy/library.ts`, `battlefleet-gothic/store.ts` | Replace three persistence implementations with one host session per open roster. Preserve pending edits when switching games and retain the draft on a conflict. |
| `vite.config.ts`, `tools/offline.mjs`, `tools/worker.js` | Move release-specific checks into each module's build. Discover assets from installed manifests instead of a fixed Vite graph. Keep large images out of the initial page load. |

### Browser rules and regression tests

Build each release's rules as a self-contained JavaScript bundle. The browser calls it for immediate feedback. The host also runs the rules in a separate QuickJS process during system upgrades. The editor and browser APIs stay out of the worker.

Use these results from the original calculators as regression targets in the separate module repositories.

| Fixture | Observed result |
| --- | --- |
| Legions Imperialis, four reference armies | All valid. Astartes 2,232, Solar 2,269, Astartes with Solar allies 2,652, Solar with Astartes allies 2,439. A 2,231 limit on the first produced a draft. A mismatched catalog hash produced `incompatible`. |
| Phalanx Muster | Legal at 3,000 with subtotals 1,250 / 1,150 / 600. Invalid at 2,999. Substituting an unknown first unit produced review status, a null total and a known subtotal of 2,750. |
| Battlefleet Orpheus | Six ships, 785 points and no issues. Setting the limit to 784 produced a one-point overage. |

The initial feasibility check used Node and QuickJS-NG compiled to WebAssembly. With the Legions catalog preloaded, both reproduced all six example totals. Repeated cold parsing triggered a QuickJS shutdown assertion in one experiment. Install-time migrations use a separate native QuickJS worker. The editor runs in the browser. Keep the release-specific catalog caching in the Legions module.

### Future migration considerations

Keep the original site available during migration. Users can export from the original browser and origin, preview in the new application, then commit copies with new host IDs. The browser validates each source file and previews the batch. The server checks ownership, release references and request format before committing the batch atomically. A generic host backup includes archived state, native documents, release pins and required snapshot data. It contains no executable modules.

| External module | Compatibility requirements |
| --- | --- |
| Heresy | Support Legion Muster v1 JSON and multi-list backups. Preserve unknown choices and subtotals. Extract the import code from the IndexedDB wrapper. |
| Gothic | Support single fleets and Gothic Shipyards v1 `.bfg` backups. Preserve ship IDs, squadrons, upgrades and commanders. Warn that this format omits archive state. |
| Legions | Validate exact snapshot bytes, schema, identities and engine pins. Deduplicate catalog blobs by hash. Keep unsupported versions exportable and read-only. Preserve the existing exact-match upgrade-copy rule. |

The first release should tolerate lost connections during an open session. Full offline reopening is a separate parity milestone before retiring the static site. Replace its fixed service-worker list with per-release manifests. Cache the shell and visited modules, defer heavy artwork, retain queued drafts by owner and release, and recheck revisions on reconnect.
