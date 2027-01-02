# {{title}} implementation plan

Module `{{id}}` · Host API 1 · ALW Module Standard 1.13

{{stage}}

Start with `{{sdk}}/docs/GETTING_STARTED.md`. Replace prompts with decisions and evidence. Mark irrelevant work with a reason.

## 0. Discovery and scope

- Identify the edition, reference application and revision, rules sources, artwork permissions, intended players and exclusions.
- For games with multiple list types, plan the picker choices, summary titles and optional list logos.
- Map controls and surfaces to the [editor theme]({{sdk}}/README.md#editor-theme). Check both modes, faction artwork and print.
- Trace one typical list from creation to print. Which interactions, visual details and results must survive a port? Which old formats need import?
- Record unknowns, conflicting sources and the decision owner.

Exit when the scope, representative list, expected results and source locations are explicit.

## 1. Catalog and documents

Map factions, choices, restrictions, cost units and stable IDs. Specify catalog provenance, generation inputs, persisted selections, derived values and schema evolution.

Exit when a fresh build reproduces the catalog and every reference in the sample resolves.

## 2. First editable force

Choose one real example. Define a blank document, an edit and its expected summary. Install in a disposable host.

Exit when the example is editable, saves and reopens unchanged after restart.

## 3. Rules and calculations

List cost boundaries, illegal combinations, incomplete states and unresolved cases. Add independent expectations below.

| Case and source | Selections | Expected total, status and findings | Test |
| --- | --- | --- | --- |

Exit when fixtures pass and malformed data is distinguished from a saveable invalid list.

## 4. Editor

Specify the selection workflow, game identity and finding targets. Check keyboard, focus, undo, redo, mobile layouts and both themes.

Exit when a player can reproduce and correct the reference force without losing selections.

## 5. Supporting features

Implement `auto-migrate` for isolated installation workers and provide complete version history in the manifest. Record supported source schemas, stable IDs and how discontinued choices remain editable. Test skipped releases, unaffected lists, profile changes with equal totals and newly illegal selections. Leave cross-edition conversion out of this module.

Plan [print layouts and options]({{sdk}}/README.md#configurable-printing), including the fallback stylesheet. Decide on examples, references, settings and exports. Explain omissions.

Exit when each advertised feature works on a representative list and every earlier supported release has explicit migration coverage through a mapping or its own version file.

## 6. Verification

Record automated results, comparison evidence, recovery checks and limitations in VERIFICATION.md.

Exit when local checks and isolated host tests pass and remaining differences are documented.

## 7. Distribution

Follow `{{sdk}}/docs/RELEASING.md`. Update download links and history.

Exit when a clean checkout supplies a verified, installable archive and checksum without rebuilding.
