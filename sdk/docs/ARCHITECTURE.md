# Host and game boundaries

Follow one edit through the [API 1 contract](../index.ts).

1. An administrator installs a trusted archive. The host validates metadata and files, stores the release by digest and controls availability. New lists start on the newest enabled release with files available.
2. The browser loads that release's rules, catalog and editor. A module can configure its rules with read-only catalog data. For a new force, create returns a fresh JSON object. An existing force starts from its persisted document.
3. Inspection produces a report. The host mounts the editor with a session. On an edit, send the complete next document through session.change. Never mutate the supplied snapshot. Keep local preferences in session settings.
4. The host manages authentication, ownership, revisions, undo, autosave, recovery, conflicts and backups. It persists an opaque game document and display summary. A game should never write directly to the host database or implement its own roster API.
5. Render new snapshots through update. Preserve focus during saves and undo. Release listeners, timers, object URLs and framework roots on dispose.

## Compatibility decisions

Can an effect be recomputed from saved selections and the pinned catalog? Compute it in rules. Does a choice change how the player builds the army? Save it in the document. Is it only a display preference? Use settings. Use stable IDs for finding targets.

Keep the [exact release archive](RELEASING.md). An isolated worker runs [automatic migration](../README.md#upgrades-and-recovery) during installation. The destination module owns conversions and profile comparisons. The host compares reports and commits one revision on the same list. Test skipped releases, silent updates, changed profiles and failures that preserve the original. JSON backups use the [host envelope](../backup.schema.json).

## Packaging boundary

The packer runs trusted author code in Node. Defer DOM work to mount. Only stage files intended for users. Bundle runtime dependencies and use release-relative URLs or session.asset. A shadow root scopes styles, while game scripts run with the player's privileges. Render user input as text and treat imported documents as data.
