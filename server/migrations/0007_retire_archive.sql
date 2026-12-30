-- Formerly archived lists return to their owners without changing saved revisions.
UPDATE rosters SET archived = 0 WHERE archived = 1;
