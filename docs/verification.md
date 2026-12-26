# Verifying the host and sample

Run these checks from the repository root after `npm ci`. Tests create temporary databases, accounts and archives. The host suite builds without the demo directory.

| Command | Coverage |
| --- | --- |
| `npm test` | SDK reproducibility and isolation, malformed archives and reports, live file upload and restore, competing writes, historical backups, ownership, archive and restore, registry changes, login and expiry, first-admin race, stale responses, save queue and recovery states |
| `npm run test:demo` | The seven reference totals, guidance, bad counts, rendered piece counts, print-sheet contents, the full player save and restart cycle, backup copies and one-time demo seed |
| `npm run check` | Client type-check and production build, Rust build, host and demo checks, final archive |
| `npm run dist` | Optimized binary, host and demo ZIPs, separate extraction and startup tests, static assets and registry contents |

## Manual browser checks

Keep test accounts and experimental releases in a disposable data directory. For example, in PowerShell use `$env:LW_DATA_DIR = Join-Path $env:TEMP ([guid]::NewGuid().ToString())` before startup. Reuse that same terminal to restart the test server. Open the address printed at startup.

1. Run `npm start`. Complete setup, confirm **No game systems installed**, create a player and sign in as the player. The player sees a private empty library with no administration controls.
2. Generate two test archives with `node tests/fixture.mjs`. Sign back in as the administrator. Install `.work/fixture-1.0.0.lwmod` and choose **Make default**. Create a note. Its input has a blue border. Save, reload and inspect its revision. The search box in the library keeps its host style.
3. Open the same note in two tabs. Save an edit in the first, then edit the second. The latter retains the local version. Choose **Save as copy** and verify both texts exist.
4. Install the second archive and switch the default. Old documents remain blue. Use **Preview upgrade**, inspect the change description, and create an upgraded copy with an orchid border. Archive and restore the copy. Disable the first release. Open a historical entry, inspect the saved JSON and download a backup. Removal should fail while lists reference that release.
5. Start the demo with `npm run demo` in a fresh data directory. Confirm that only Little Wars is installed. Follow the [sample workflow](little-wars-handoff.md#first-integration-test). Check the rule finding, undo and redo, revision history, ledger, parade ground, red and blue flags, print preview and file import.
6. Keep an editor open and stop the server. Change a count. Confirm **Save failed** and the retry, copy and export actions. Restart the same installation. Open another tab and review the unsaved draft before confirming a save. Retrying a stale draft in the first tab should show a conflict.
7. Test both themes, keyboard navigation and a phone viewport. Verify the print preview contains only the muster sheet. Compare the last saved quantity and summary after returning to the library.

The browser needs a connection to open an editor for the first time. A different browser profile does not share IndexedDB drafts. A JSON backup contains selections and the release reference, so retain the matching module archive separately.
