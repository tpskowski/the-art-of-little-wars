# Starting a game system

Use Node.js 22.18+ with npm. Run `npm ci` in the host checkout. These commands run from the host root on Windows and Unix. The destination’s parent must exist on the same drive as the host. Use a **new** directory. The generator refuses even an empty existing folder and never runs Git or installs dependencies.

## Choose a starting point

For a port or a game whose rules still need research, start with a plan.

```sh
npm run module:create -- --id river-guard --title "River Guard" --destination ../alw-river-guard --plan-only
npm run module:check -- ../alw-river-guard
```

Open the new folder as its own project. Give the agent the location of your reference materials and this prompt.

> Read AGENTS.md, PLAN.md and the linked SDK standard. Review the supplied rules and reference application. Complete PLAN.md with edition, sources, scope, representative lists, expected calculations, game-specific editor workflows, migration choices and measurable acceptance tests. Identify unknowns and cite evidence. Stop after planning.

For an immediately editable example, use `--starter` instead of `--plan-only`. This example uses a separate folder so you can try both.

```sh
npm run module:create -- --id river-guard --title "River Guard" --destination ../alw-river-starter --starter
node tools/cargo.mjs build
cd ../alw-river-starter
npm ci
npm run check
npm run test:host
```

To continue an approved plan, generate the starter beside the planned repository at the same directory depth. Copy the new implementation files (`src/`, `tests/`, `tools/`, `alw.json`, manifest, npm files and tsconfig) into the planning repo after reviewing conflicts. Keep the completed plan and instructions. Update the stage text in PLAN.md and README.md. The starter is optional for existing codebases.

## Try the first edit

The starter edits a single force name. The SDK stages its public `src/` and root manifest, then builds `dist/river-guard.lwmod`. Install it in a disposable host, create a force, type a name, wait for **Saved**, and reload. The [testing guide](TESTING.md) explains what the automated test covers.

Replace the demonstration document, rules, editor and `tests/scenario.mjs` together. Expand the starter’s [migration](../README.md#implementing-automatic-migration) and tests whenever saved selections, rules or profiles change. Only public files belong in src/ for this unbundled starter. Update the build if you adopt a framework. The starter borrows the host’s SDK, TypeScript and test tools at development time. Keep the two checkouts at the same relative locations or update alw.json, tsconfig.json and documentation links.

Before distributing, follow the [release checklist](RELEASING.md). Players only need the archive and a compatible host.
