-- Only unacknowledged messages live here. No copy of the document is needed.
CREATE TABLE update_notices (
    roster_id TEXT NOT NULL REFERENCES rosters(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    report TEXT NOT NULL CHECK (json_valid(report)),
    PRIMARY KEY (roster_id, revision)
);
