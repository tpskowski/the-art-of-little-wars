# Rules, data and evidence

## Before writing the calculator

Record the edition, source versions, errata cutoff, provenance and redistribution permissions for data, art and fonts. Keep unshippable reference material out of staging. Define a repeatable catalog build and record input and output digests when transforming data. Test for duplicate IDs, broken links, unexpected removals and invalid defaults.

Assign durable keys independent of labels and sort order. Distinguish a catalog unit ID from an occurrence ID when the same unit can appear twice. Store player selections, overrides and notes. Derive totals, restrictions and warnings on demand. Write down how an unknown ID is handled.

## Inspecting drafts

Use the [report contract](../README.md#rules-and-summaries). A structurally unreadable document throws. A readable list with an illegal choice needs a report and must remain editable. Choose statuses consistently. Document ambiguous rules, precedence and when manual review is required.

Keep money-like quantities in integer units. For an illustrative half-point system, three figures at 1½ points produce a known amount of 9 with scale 2. If a fourth choice has no price, keep 9 as known and set total to null. Avoid silently treating a missing price as zero.

Give findings stable codes, readable messages and targets pointing to the offending selection. Test the same input twice, a legal boundary, one step beyond it, and a correction that removes the finding. Keep expected figures independent from the implementation.
