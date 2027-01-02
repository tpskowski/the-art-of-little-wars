# {{title}}

ALW module `{{id}}` for host API 1.

{{stage}}

## Download and installation

In **Administration → Game systems → Install package**, browse for the trusted .lwmod file or enter a direct HTTPS link. Verify its SHA-256 before confirming. The game is enabled immediately. Choose **Update** to check the saved source or provide a newer package.

Install ALW 0.1.4 or later first. Installing a new release automatically updates active and archived lists. Only affected lists show a notice when next opened. Use **Version history** on the game page to review changes.

## Development

For normal releases omit `epoch`. If you reset numbering follow the SDK rules for `epoch` and require ALW 0.1.6 or later.

The starter packages optional `src/assets/library/card.jpg`, `src/assets/library/banner.jpg` and a transparent `src/assets/library/logo.png` for the ALW 0.1.5 system heading. Put the game title on the card and leave the count to the host. Keep editable originals in `docs/library-card/`.

The editable starter includes an optional [print renderer]({{sdk}}/README.md#configurable-printing) with [shared layout helpers]({{sdk}}/README.md#shared-print-styles). Extend both the renderer and fallback sheet as you add selections.

For optional game types, see [subsystems]({{sdk}}/README.md#subsystems). Keep a default for older hosts and test every choice.

Read [the plan](PLAN.md) and `{{sdk}}/docs/GETTING_STARTED.md`. For a generated starter, install host dependencies with npm ci in the host, then run npm ci and npm run check here. Build the host before npm run test:host or npm run release.

Before each subsequent release, replace the starter example with real, anonymized cases and add each earlier supported version to `tests/migration-fixtures.json` when all cases match. For different expectations use a separate group or an unmapped `tests/migrations/<version>.json`. See `{{sdk}}/docs/TESTING.md` for the expected documents, statuses and messages.

See [verification](VERIFICATION.md) and [release history](CHANGELOG.md). Add direct download links, game features, limitations, sources and licensing before distribution.
