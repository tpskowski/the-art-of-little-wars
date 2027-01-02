# {{title}} working instructions

This repository owns game system `{{id}}` for ALW host API 1. Follow ALW Module Standard 1.13.

Use the [editor theme]({{sdk}}/README.md#editor-theme) for shared colours and typography. Include fallbacks for older hosts.

1. Read PLAN.md, `{{sdk}}/README.md` and `{{sdk}}/docs/MODULE_STANDARD.md` before implementation. Follow the linked topic guides for your task. The SDK types, schemas and host define compatibility.
2. Work here by default. Keep game behavior out of the host. Report any required sibling changes and why. Use relative paths. If the SDK is absent, document the missing dependency before claiming host verification.
3. Preserve source attribution, stable catalog IDs and readable older documents. Keep calculations independent of the editor. Allow incomplete and illegal drafts. Bundle runtime assets.
4. Use isolated test data. Never use a personal library. Once implemented, run `npm run check` and record results. Before distribution run `npm run release` and retain the exact archive and checksum under releases/. Never replace existing release bytes.
5. Update the plan with game-specific constraints, evidence and unresolved questions. Keep permanent exceptions here. Do not invent rules or mark unverified work complete.
6. Keep `firstSupportedVersion` fixed in `alw.json`. Maintain `auto-migrate` for every supported release in this edition. Preserve discontinued selections and explain changes to selected profiles. Test skipped releases and lists that become invalid. Use a separate game ID for another edition.
7. Include all earlier and current release notes in manifest.history. Cover every older supported release explicitly. Group identical cases in `tests/migration-fixtures.json` and keep different cases separate. Verify every original archive independently. Mark only fixture data as generated. See `{{sdk}}/docs/TESTING.md`.
