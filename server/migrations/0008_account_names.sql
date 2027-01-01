-- Keep username as the unique, case-insensitive sign-in key.
ALTER TABLE accounts ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
UPDATE accounts SET display_name = username;
ALTER TABLE accounts ADD COLUMN email TEXT CHECK (email IS NULL OR email = username);
