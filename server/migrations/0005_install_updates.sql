ALTER TABLE rosters ADD COLUMN created_version TEXT;
UPDATE rosters SET created_version=COALESCE(
    (SELECT json_extract(migration,'$.from') FROM revisions
     WHERE roster_id=rosters.id AND migration IS NOT NULL ORDER BY revision LIMIT 1),
    (SELECT version FROM releases WHERE digest=rosters.release_digest));

-- Keep history and the version identity even after deleting executable files.
CREATE TABLE system_history (
    system_id TEXT NOT NULL,
    version TEXT NOT NULL,
    digest TEXT,
    notes TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(system_id,version)
);
INSERT INTO system_history(system_id,version,digest) SELECT system_id,version,digest FROM releases;
