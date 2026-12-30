-- Keep existing enable/disable choices and all roster references intact.
DROP INDEX default_per_system;
ALTER TABLE releases DROP COLUMN is_default;
ALTER TABLE releases ADD COLUMN source_url TEXT;
ALTER TABLE releases ADD COLUMN source_file TEXT;
