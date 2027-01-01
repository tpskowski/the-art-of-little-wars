# Module verification

Run these commands from an implemented game repository. Install the reference host dependencies with `npm ci` there first. The generated starter uses the host's TypeScript, packer, DOM test library and server harness. Build the debug executable with `node tools/cargo.mjs build` in the host. To reuse a separate build set CARGO_TARGET_DIR to the absolute directory containing debug/.

| Command | Expected evidence |
| --- | --- |
| `npm ci` | A clean installation from the lockfile |
| `npm run typecheck` | Static checks on the module source |
| `npm test` | Game-specific rules, fixtures, and document tests |
| `npm run build` | A public package and digest in dist/ |
| `npm run test:package` | Manifest, inventory, required assets and package integrity |
| `npm run check` | Type check, unit tests, build and package verification |
| `npm run test:host` | Install the built candidate and exercise a disposable library |
| `npm run release` | Complete validation including host integration before retention |

## Extending the starter

The starter compares the built bytes to a fresh SDK build, checks the inventory, and exercises the name input in a simulated DOM. Its HTTP test installs the same bytes in a temporary host, checks that the release is enabled immediately, fetches the UI asset, saves a draft and an edit, restarts and compares the reopened document. Adapt tests/scenario.mjs when the editor changes. The generated release command calls this host check directly with the bytes it retains.

Use a new private data directory and an ephemeral loopback port. Stop the process and clean up after each test, even on failure. Never use a personal library. Missing dependencies or a missing server must fail required release checks.

## Historical lists

In a disposable host library, install an earlier package, save examples and update directly to the candidate. Verify the preview count, progress, saved selections, findings, pending notices and version history. Confirm that earlier packages stay installed for offline drafts and that failed migrations retain their original release.

For each earlier retained release, create `tests/migrations/<version>.json` using its exact source version. The generator supplies a first example. Replace it with representative, anonymous lists saved by that release. Write the expected result independently of the converter.

```json
[
  {
    "document": { "name": "Guard" },
    "expected": { "name": "Guard" },
    "status": "valid",
    "changes": []
  }
]
```

The starter's package, host and release checks load the original catalog and release identity from the retained archive, verify its inventory and checksum, and run the candidate rules on each input. The checks compare the entire converted document, the inspection status and the module's change messages. The host computes additional differences separately. Include rule parameter changes that leave a finding's code and targets unchanged. Keep input lists stable when updating the expected results for a new release.

The static checker validates the files without executing module code. Missing or malformed cases fail a new candidate and produce warnings on an already retained version. The checks cover only the lists provided, so include discontinued choices, overrides and notes. Keep these files outside the package.

## Before a real game release

- Verify catalog references, native examples, legality boundaries and invalid drafts against independent fixtures.
- Exercise undo, redo, conflict handling, export and import as a separate copy. Keep fixtures from earlier releases. Test automatic updates from each supported schema, including skipped releases and a style-only change. Check that a selected profile change with equal totals produces a message while an unselected one stays quiet. Retain discontinued choices and verify the editor can correct them. Test malformed input, disabled releases and a failed conversion without overwriting a list.
- Verify keyboard and mobile editing, theme changes and print where advertised in an actual browser. Include a prefixed deployment when resolving assets.
- For configurable printing, render each layout from the same edited snapshot. Compare names, selections, totals and any intentional omissions with the original print stylesheet. Check literal markup in names, empty and oversized lists, landscape, grayscale and ink-saving output. Verify repeated table headings and forced breaks in browser print preview. Test an older package without the optional export.
- Record exact versions, commands, pass/fail results and gaps. A package test alone cannot verify a game.

For changes to this kit run `npm run test:modules` from the host after building its debug binary. The tests create disposable repositories under .work/.
