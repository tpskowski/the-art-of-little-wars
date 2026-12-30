# Porting an existing army builder

## Capture a baseline

Pin the reference revision and edition. Identify the parts you have permission to reuse. Inventory catalogs, fonts, artwork, logic, user settings, browser storage and external services. Record the startup path and walk through adding, changing and removing one selection. Keep private reference files out of the release.

Capture several independent examples before changing code. For each, record the inputs, selections, expected cost breakdown, findings, and a screenshot or description of the workflow. Include a blank list, duplicate units, an illegal combination and a large list. Record edge cases specific to the game.

## Port one complete example first

1. Build the [catalog and document model](RULES_AND_DATA.md). Map old identifiers explicitly. Decide whether legacy list import is supported and document limits.
2. Extract a deterministic calculator. Preserve original rounding, selection order where meaningful, restrictions and exceptions. Replace internal app storage with the [host session](ARCHITECTURE.md).
3. Install one end-to-end slice. Create a representative list, edit it, save, restart and reopen it. Check the summary against the baseline.
4. Expand coverage by faction or subsystem. Compare complete outcomes, including illegal choices. Record each intentional difference and its justification. Avoid regenerating expected results from the new calculator.
5. Review layout and interactions alongside the original at matching sizes. Check optional tools, printing and recovery. Keep old backup import separate from native ALW migration.

Finish with the [test matrix](TESTING.md) and [release checklist](RELEASING.md). State which original features, editions and formats remain unsupported.
