# ALW Module Standard 1.13

This standard describes how ALW repositories are maintained. It applies to new game modules. Existing implementations can adopt it without reorganizing working code or republishing unchanged releases.

## Required for host compatibility

The [SDK](../README.md), [public types](../index.ts), [manifest schema](../manifest.schema.json), [backup schema](../backup.schema.json) and host implementation define API 1. The host consumes a packaged release. It does not read a module repository, its npm scripts or development documents. Use the [architecture guide](ARCHITECTURE.md) to decide where behavior belongs.

| Identifier | Change it when |
| --- | --- |
| Module standard 1.13 | Development conventions change. Document revisions here. |
| hostApi | A new runtime contract is supported by the host. |
| manifest.version | Any distributed bytes change, even CSS or examples. |
| documentSchema | The format of a saved game document changes. |

Keep manifest.id stable within an edition. Use a separate ID for a new edition. The host checks updates against the highest installed epoch and then semantic version for this ID. Host 0.1.4 runs [automatic migration](../README.md#upgrades-and-recovery) during installation for active and archived lists. API 1 packages without that capability remain installable.

## ALW repository conventions

Set `firstSupportedVersion` in the project’s `alw.json` to the first release players can rely on. Keep it fixed across subsequent releases. The shared release workflow pins the [first committed declaration](TESTING.md#historical-lists) and its original epoch. This is an authoring setting. The host still attempts lossless updates and keeps the original list on failure.

- Include complete player-facing [version history](../README.md#version-history) in each new manifest. Make rule entry points usable in the isolated migration worker.
- New modules must declare `auto-migrate` from the first release and implement `migrate`. Keep the path from every supported release of this edition, including skipped versions. Test preservation of selections, invalid lists, discontinued items and changes to selected profiles with unchanged totals. Document support and limitations in the verification record.
- For every older supported version include at least one representative [migration case](TESTING.md#historical-lists) via an explicit group in `tests/migration-fixtures.json` or its own `tests/migrations/<version>.json`. Mark only the case data as generated in GitHub reviews. Check the complete expected document, verdict and module messages before retention. Existing published packages keep their original bytes.
- Use `alw-<id>` for the repository. Keep the reference host beside it, with relative paths. Document any different layout.
- Keep permanent instructions in AGENTS.md and a game-specific plan in PLAN.md. Reference these guides instead of copying them. Include edition, exclusions, evidence, milestones and acceptance tests. See [starting a game](GETTING_STARTED.md) and [porting](PORTING.md).
- README.md should identify the game, current download and checksum, supported API, installation, features, development workflow, limitations, sources and licensing. Record test evidence in VERIFICATION.md or docs/VERIFICATION.md and release history in CHANGELOG.md.
- A planning project can stop there. For implementation, keep manifest.json and locked npm metadata at the root. Use Node.js 22.18+ and cross-platform scripts. Keep dependencies, build/ staging, dist/ candidates and .work/ test data ignored. Retain [versioned releases](RELEASING.md).
- Implement the [command interface and tests](TESTING.md). Keep [rules and data](RULES_AND_DATA.md) independent of [editor presentation](DESIGN.md).
- A module can select a list row color using the optional summary accent documented in the [SDK](../README.md). Keep game-specific color choices in the module.
- If the game has library art, stage finished JPEGs and an optional transparent `logo.png` under `assets/library/` in the archive. Export finished list artwork inside each module as optional `assets/library/list-logo.png` and `assets/library/list-logo-dark.png`. Keep editable sources in the game repository outside the build. See the [SDK](../README.md#library-artwork).
- For a game with distinct list types, the optional [subsystem picker](../README.md#subsystems) lets the player choose before creation. Keep the selection and any restrictions in the module document and rules.
- To show game types beside points, report the saved type’s title in `summary.subsystem` and export its transparent PNG under `assets/library/subsystems/`. Check the [filename convention](../README.md#library-artwork) and test each choice and upgraded list.

## Recommendations

Use the [shared editor theme](../README.md#editor-theme) for surfaces, type and controls. Keep game artwork, faction colours and print styles in the module. Check both modes on a real roster. Use the [shared print styles](../README.md#shared-print-styles) where useful. For [configurable printing](../README.md#configurable-printing), keep layout and option IDs stable across releases and test the original print stylesheet too.

Use src/, tests/, assets/ and tools/ where they help. The layout inside these directories, UI framework and test runner are game decisions. A tiny module can use plain ES modules. Larger games may want a separate catalog build. Document exceptions in AGENTS.md.

## Audit a checkout

From the host run `npm run module:check -- ../alw-river-guard`. The checker reads files without executing module code, invoking npm scripts or writing to the target. A PLAN.md without root manifest, package.json or releases/ selects planning checks. Other checkouts require implementation metadata.

Errors include unreadable metadata, invalid manifests, mismatched versions and damaged retained packages. A candidate without `auto-migrate` fails the audit. A retained legacy version receives a warning so its original bytes can be preserved. Warnings also flag missing scripts, documentation or a current release. Tips suggest improvements. Exit codes are 0 for no errors, 1 for errors and 2 for invalid usage.

This is a static review of local development files. It recognizes common root ignore patterns only. Confirm Git tracking in a clean checkout. It cannot prove that tests pass, that a deleted release once existed, that an archive is trustworthy, or that the installer accepts it. Run the isolated host tests for that release before distribution.

## Revision history

- 1.13 lets a project declare its first supported release in alw.json. The host API and archives are unchanged.
- 1.12 allows explicit sharing of identical migration cases and requires complete coverage in static checks even after retention. API 1 and package formats stay unchanged.
- 1.11 adds optional shared print styles and a printable starter with a fallback sheet. Test both paths against the same edited document.
- 1.10 recommends stable IDs for optional print layouts and controls. The manifest and host API number are unchanged.
- 1.9 recommends inherited editor theme variables, available in ALW 0.1.22. They are optional for API 1.
- 1.8 documents optional game type logos and summary titles on ALW 0.1.19. Host API 1 and the manifest are unchanged.

- 1.7 documents optional subsystem choices on ALW 0.1.17. The manifest and host API number are unchanged.
- 1.6 documents optional numbering resets using `epoch` on ALW 0.1.6 and later. Omit it for normal releases.
- 1.5 adds an optional transparent system logo and a PNG signature check. API 1 stays unchanged.
- 1.4 requires version history in new releases. Host 0.1.4 adds the optional history field and moves automatic updates to installation.
- 1.3 requires historical list fixtures for new release candidates. This authoring change leaves host API 1 and the archive format unchanged.
- 1.2 requires lossless first-open migration support in new modules. API 1 adds an optional `auto-migrate` capability. Older hosts that reject this capability need a host update before installing new modules.
- 1.1 adds optional library artwork conventions and checker warnings for JPEG names and signatures. API 1 and the manifest schema are unchanged.
- 1.0 established the initial module development conventions.
