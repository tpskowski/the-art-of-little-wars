# Little Wars sample handoff

The first integration needs the rules for one playable preset, a few example forces and their expected results. **Rules notes and examples are sufficient for the handoff.** The host can be built and tested independently. The integration step turns the material into a browser module.

## What each side owns

| Work | Owner |
| --- | --- |
| Source references, piece types, costs, example forces and which findings are advisory | Sample preparation |
| Accounts, installation, package tooling, editor lifecycle, library, undo, save conflicts and backups | Host |
| Browser rules, force editor, print view, sample assets and a packaged release under `modules/little-wars/` | Sample integration |

## First preset

Use the 150-point selection variant in H. G. Wells’s [*Little Wars*, chapter III, “Composition of Forces”](https://www.gutenberg.org/files/3691/3691-h/3691-h.htm). Keep the cost table, exact target and advice inside the module. Distinguishing an incomplete draft from an invalid one is an editor convention.

| Check | Infantry | Cavalry | Guns | Expected points | Expected result |
| --- | ---: | ---: | ---: | ---: | --- |
| Balanced | 60 | 40 | 3 | 150 | Valid |
| Infantry and artillery | 100 | 0 | 5 | 150 | Valid |
| All cavalry | 0 | 100 | 0 | 150 | Valid |
| Cavalry and artillery | 0 | 80 | 3 | 150 | Valid |
| Infantry-heavy | 110 | 0 | 4 | 150 | Valid |
| Remove one cavalry figure from Balanced | 60 | 39 | 3 | 148½ | Incomplete, can save |
| Add one cavalry figure to Balanced | 60 | 41 | 3 | 151½ | Invalid, can save |

Use integer half-points internally. Infantry costs 2, cavalry 3 and a gun 20 against a target of 300. Reject negative and fractional piece counts in the editor and during import. Composition or crew advice can accompany a valid force.

## Integration boundary

Use the [manifest](../PLAN.md#one-package-per-release) and [browser interface](../PLAN.md#what-a-module-implements). The SDK supplies the packer. The initial sample only needs the following behavior.

- **Create.** The rules entry exports `create(setup)`. It returns the module’s JSON document. The module chooses its own field names. The host keeps owner, revision and release references outside it.
- **Inspect.** The same entry exports `inspect(document)`. It returns a summary, status, cost and findings. The browser calls it after edits and when reopening a list. Game-specific import errors stay in the module.
- **Edit.** The UI entry exports `mount(root, session)`. Read the initial document and report from `session.snapshot`. Emit a complete replacement through `session.change(nextDocument)`. Return `update(snapshot)` and `dispose()` so undo, reload and closing the editor work. Keep styles scoped to the module.
- **Print.** Supply a printable force summary showing the piece counts, points and current status. The host supplies the print action.

## First integration test

Install the archive on a clean host. As a player, load Balanced, add one cavalry figure, see the warning and save. Restart the server, reopen that force and verify 151½ points. Undo the excess by removing one cavalry figure, verify 150, then print and export. Import the export as a separate copy. Disabling the release must leave both raw documents downloadable.
