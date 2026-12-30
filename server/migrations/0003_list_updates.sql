-- A release transition belongs to the ordinary edit history. No extra document
-- or release dependency is retained when that revision ages out.
ALTER TABLE revisions ADD COLUMN migration TEXT
    CHECK (migration IS NULL OR json_valid(migration));
