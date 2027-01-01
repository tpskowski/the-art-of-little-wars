# Little Wars

The only playable game bundled with The Art of Little Wars. This module implements a particular 150-point selection preset for **Fight to a Finish**, based on [H. G. Wells’s Little Wars, chapter III](https://www.gutenberg.org/files/3691/3691-h/3691-h.htm). Wells also describes other ways to select a force.

## Playing with the editor

Choose **New force** to open a blank force directly. Edit the name in place. Select the flag to switch between red and blue. Change a quantity with the buttons, a whole number, or the up and down keys. The **Ledger** shows price and subtotal by arm. **Parade ground** draws ranks of ten and can edit the same selections. **View muster sheet** shows the original editor sheet. Use **Print** from any view to choose an illustrated **Muster sheet** or **Compact roster** on hosts with configurable printing. Both offer move time, findings and crew rules. Ink-saving mode omits artwork. Earlier hosts print the original sheet.

A blank force is incomplete. Exactly 150 points is valid. A higher total is invalid for this preset. All three states can be saved. The editor rejects fractional and negative figure counts, and limits each count to 9,999. The parade draws at most 150 figures of each troop type and 15 guns, and states when it shows only part of a larger draft. All totals always use the full counts.

| Arm | Points per piece | Stored half-points |
| --- | --- | --- |
| Infantry | 1 | 2 |
| Cavalry | 1½ | 3 |
| Artillery | 10 | 20 |

Composition and crew guidance are advisory. The time estimate uses two seconds per soldier plus a minute per gun. Balanced therefore has 103 pieces, 150 points and an estimated move time of 6 minutes 20 seconds. The [handoff](../../docs/little-wars-handoff.md) gives all seven reference cases.

## Files and checks

- [Manifest](manifest.json) and [catalog](catalog.json) declare the pinned release and costs.
- [Rules](rules.mjs) check structure and return a report using integer arithmetic.
- [Editor](ui/index.mjs), [templates](ui/templates.mjs), [print layouts](ui/printing.mjs) and [styles](ui/theme.css) own the complete game interface and print layout.
- [Test fixtures](../../tests/fixtures/little-wars/) stay outside the installed package. [Artwork credits](../../docs/artwork.md) describe the original assets.
- The module includes the [finished library card](assets/library/card.jpg) from version 1.0.1. The [editable sample](../../docs/library-card/index.html), [logo](../../docs/library-card/logo.svg) and [photograph](../../docs/library-card/img-052b.jpg) remain outside the package.
- Version 1.0.7 includes version history and requires ALW 0.1.4 or later. It preserves schema 1 forces and compares selected profiles, costs and move time. Forces with guns also report changes to crew requirements and suggested ratios, even when the same warning applies. Earlier forces with unchanged rules update silently.

From the repository root, run `npm run test:demo` to test the formulas, markup, interactions, package installation and restart. Use `npm run pack:demo` to write `dist/little-wars.lwmod`. Increment the manifest version before distributing changed files. Use a fresh disposable data directory for repeated unreleased builds.
