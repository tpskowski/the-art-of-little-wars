# Verifying the host and sample

## Parchment themes

The production client ran in the built-in browser with sample library records and packaged artwork. At 1280 pixels, both previews showed the same layout with different palettes. Applying Umber survived a reload. The game page kept its illustration and showed the dark list artwork. In a 320-pixel frame, the picker fit both samples and controls. Cancel and Escape each restored the previous theme after previewing another option.

## ALW 0.1.19 library rows

The client build, 31 host tests, six Rust integration tests and five module kit tests passed on Windows. The module kit tests are included in the host count. Both module release workflows passed. The static checker verified 14 Battlefleet Gothic archives and 34 Horus Heresy archives without warnings or errors.

In disposable libraries, Battlefleet Gothic 0.3.1 to 0.3.2 upgraded all three fleet types and Horus Heresy 0.1.32 to 0.1.33 upgraded Phalanx Muster. The saved documents were unchanged and the refreshed summaries identified the game types. Each upgraded fleet matched its own packaged PNG.

The built-in browser showed the library with sample rows and packaged artwork from four games. Review covered both themes at 1280 pixels, the fleet page, and narrow layouts in 350 and 380 pixel frames. The preview used the library component with sample data. The host tests exercised saving and migration separately.

## ALW 0.1.18 saved-list migrations

Built the x64 portable host and the Windows ARM64 installer. Verified the installer version and SHA-256. The ARM64 release server passed the Horus Heresy isolated host test. It upgraded Phalanx Muster from 0.1.31 to 0.1.32 in 7,873 ms with the expected revision, document and summary. The x64 server also passed a same-package retry after a simulated missing catalog, converting the remaining list in 10,415 ms. Both checks used disposable data. The installer was not run against an existing library.

## ALW 0.1.17 game type selection

On Windows x64 with Node 24.18.0, `npm run check` passed the client build, 29 host tests, six Rust integration tests, demo checks and packaging. The host UI fixture covers direct creation, the multi-game dialog, cancellation, image and text choices, the pinned release and the setup passed to rules. The SDK fixture checks default and per-choice creation and missing card assets.

Headless Chrome loaded Horus Heresy 0.1.20 in a fresh library. Cards appeared side by side at 1100 pixels and stacked at 390 pixels. Cancel left the library empty. Both selections opened the matching editor setup and persisted distinct Primary defaults. Mobile width was simulated.

The x64 installer built and its checksum matched. The Windows x64 smoke test passed client assets, navigation, backup, restart, port conflict and tray checks. Setup, uninstall and ARM64 were not tested for this build.

## ALW 0.1.7 Windows release

Both portable ZIPs started from clean directories. The x64 Windows smoke test passed release checks, client asset comparison, system navigation, backup, restart, port conflict handling and tray startup and shutdown. Both installer builds checked the server architecture. ARM64 was cross-compiled on x64 and awaits a runtime test on Windows on Arm. Setup and uninstall were not exercised. The local bundle passed checksum verification for both installers and all four game packages.

Run these checks from the repository root after `npm ci`. Tests create temporary databases, accounts and archives. The host suite builds without the demo directory.

| Command | Coverage |
| --- | --- |
| `npm test` | SDK reproducibility and isolation, malformed archives and reports, live file upload and restore, competing writes, historical backups, ownership, archive and restore, registry changes, login and expiry, first-admin race, stale responses, save queue and recovery states |
| `npm run test:demo` | The seven reference totals, guidance, bad counts, rendered piece counts, print-sheet contents, the full player save and restart cycle, backup copies and one-time demo seed |
| `npm run check` | Client type-check and production build, Rust build, host and demo checks, final archive |
| `npm run dist` | Optimized binary, host and demo ZIPs, separate extraction and startup tests, static assets and registry contents |

## Library artwork upgrade

For 0.1.2, the host, demo, generated module and Windows x64 and arm64 smoke tests passed. The compiled client contained no game JPEGs. The library regression test covers an older package, a new release with artwork, disabling that release and a grid of 33 systems.

In a disposable library, install Horus Heresy 0.1.0 and save an example. The registry should report neither card nor banner. Update to 0.1.2 and check that both flags are set, the new labels are Battle Group and Battle Groups, and the saved example still opens with its original digest. This check passed. The authenticated asset responses for the five cards and four banners also matched the game sources byte for byte.

## Automatic list updates

Current regression tests keep the source packages installed. They recover a local draft after two upgrades, save a copy under the original rules and verify that a disabled target offers no migration until re-enabled.

### Earlier migration runs before draft retention

In separate temporary libraries, the Windows ARM64 release server and the extracted x64 portable host each migrated 38 historical lists from 18 older packages during installation. All lists were active on ARM64. On x64, 19 were archived and stayed archived. Each run checked intermediate progress, full documents, IDs, creation versions, revisions, destination digests, pending notices and release history. Both removed all 18 unused packages. Two Old World fixtures cover the Cygor cost change from 215 to 205 points.

| System | Earlier releases | Destination | Lists |
| --- | --- | --- | ---: |
| Battlefleet Gothic | 0.1.0, 1.0.0 through 1.0.2 | 1.0.3 | 4 |
| Horus Heresy | 0.1.0 through 0.1.3 | 0.1.4 | 4 |
| Legions Imperialis | 0.1.0 through 0.1.5 | 0.1.6 | 24 |
| The Old World | 0.1.0 through 0.1.3 | 0.1.4 | 6 |

`tests/migration.test.mjs` exercises updates across accounts, archive preservation, failure recovery and private notices. `tests/upgrade-ui.test.mjs` checks the preview count, progress bar and history page. The demo rules tests compare selected and unused profiles and changed crew requirements. `tests/module-kit.test.mjs` checks historical documents, statuses and change messages.

## Manual browser checks

Keep test accounts and experimental releases in a disposable data directory. For example, in PowerShell use `$env:LW_DATA_DIR = Join-Path $env:TEMP ([guid]::NewGuid().ToString())` before startup. Reuse that same terminal to restart the test server. Open the address printed at startup.

1. Run `npm start`. Complete setup, confirm **No game systems installed**, create a player and sign in as the player. The player sees a private empty library with no administration controls.
2. Generate two test archives with `node tests/fixture.mjs`. Sign back in as the administrator. Install `.work/fixture-1.0.0.lwmod`. Confirm it is enabled immediately. Create a note. Its input has a blue border. Save, reload and inspect its revision. The search box in the library keeps its host style.
3. Open the same note in two tabs. Save an edit in the first, then edit the second. The latter retains the local version. Choose **Save as copy** and verify both texts exist.
4. Leave a note open in the first tab. In the second tab, choose **Update** and install the second archive. Verify the list count, completion and both installed releases. Edit the stale note in the first tab and save the conflicting draft as a copy. Reopen the original and verify its orchid border, text and ID. Disable 2.0.0 and check that **Update** explains how to enable it without offering to migrate the copy. Enable 2.0.0 and retry the update.
5. Start the demo with `npm run demo` in a fresh data directory. Confirm that only Little Wars is installed. Follow the [sample workflow](little-wars-handoff.md#first-integration-test). Check the rule finding, undo and redo, revision history, ledger, parade ground, red and blue flags, print preview and file import.
6. Keep an editor open and stop the server. Change a count. Confirm **Save failed** and the retry, copy and export actions. Restart the same installation. Open another tab and review the unsaved draft before confirming a save. Retrying a stale draft in the first tab should show a conflict.
7. Install from a stable HTTPS package link and verify **Update** checks it after reload. Test an unchanged link, a newer package, canceling a preview and a manual URL override. For a package with automatic migration, verify that installation updates the saved lists before anyone opens them.
8. Test both themes, keyboard navigation and a phone viewport. Verify the print preview contains only the muster sheet. Compare the last saved quantity and summary after returning to the library.
9. Install the test fixture alongside the demo. Check **My library** for one card per system, including when both fixture versions are enabled. Open **Test field**, reload `/test-field`, and use **New note**. Check that **Back to lists** returns to Test field. Search and archive a note there. Verify that **Little Wars** shows only forces and **View all lists** includes both games. Test Back and Forward, an old `#/systems/test-field` bookmark, and a missing system ID.

10. With more than ten active lists across games, check that **Recent lists** shows the ten latest edits. Choose a game with older saves. Check that those saves appear, archived lists stay hidden, and the link opens the selected game. Choose **All games** to reset the filter. At phone and tablet widths, check that all cards wrap above the recent lists without horizontal scrolling.

The browser needs a connection to open an editor for the first time. A different browser profile does not share IndexedDB drafts. A JSON backup contains selections and the release reference, so retain the matching module archive separately.
