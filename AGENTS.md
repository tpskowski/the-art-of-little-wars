# Working on The Art of Little Wars

Keep game-specific rules, catalogs and editors in modules. The Rust installer, SDK types, schemas, report checks and browser contract must agree. Preserve compatibility with installed releases and saved documents.

When changing module authoring, read [ALW Module Standard 1.13](sdk/docs/MODULE_STANDARD.md) and [the SDK](sdk/README.md). Update the standard, templates, generator, static checker and regression tests together where affected. Document conventions separately from runtime requirements. Version changes to the standard independently of API and game releases.

Keep each game’s first supported version fixed. Keep migration coverage explicit for every older supported release. Share only identical cases through `tests/migration-fixtures.json`. Verify each original archive, checksum and catalog independently. Keep mappings visible in review.

Work in this repository by default. Use temporary projects and isolated libraries for integration tests. Do not rewrite sibling repos to satisfy a check. For starter changes, install host dependencies, build the debug host and run `npm run test:modules`. The full workflow is in [README.md](README.md).
