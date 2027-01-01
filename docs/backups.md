# Backups and recovery

Use a trusted ALW binary and trusted archives. A recovery point contains every player's private data, password hashes, session records, saved package sources and executable game code. Protect the backup directory, mirror, recovered copies and keys. Save browser edits first. Unsaved drafts live only in the browser.

## First recovery point

Run as the same OS user as the server. Set `LW_DATA_DIR` to the absolute library path or pass `--data-dir PATH`. The default is the regular host's library, including on Windows. Select the demo library explicitly when needed. Check the startup log for the data directory. Use a local filesystem with working file locks and atomic rename.

```sh
little-wars --version
little-wars backup capabilities --json
little-wars backup create full --json
little-wars backup list --json
little-wars backup status --json
```

The default repository is `alw-backups/` in the data directory. Keep a second copy on independent storage. Use `--destination DIR` for a different repository on any catalog command, including subsequent lookups by ID. Use `create full --export NEW_FILE` for an additional checked copy outside the library. The Windows tray uses this option.

The full snapshot covers accounts, roles, settings stored in SQLite, release identities and history including epochs, enabled and disabled games, saved armies, retained revisions, update notices and migration reports. Migration 7 returned formerly archived armies to their owners while keeping their revisions. ALW copies all files in each registered game's inventory, including its manifest, executable code, catalogs and artwork. Keep original .lwmod downloads for repairs. Staging files, orphan modules, browser data, application binaries, deployment settings, backup control files, keys and earlier backups stay out of the payload. Save operator policy and the matching host release separately.

## Administration

Open **Administration → Backups** to create a full archive, inspect account and game counts, verify a point, copy it to the configured mirror, prune old points or recover a private copy. **Recover copy** places a clean library under `.alw-control/recovered/<recovery-id>/`. Record the returned location. Stop any test server using that copy before removing it. In-place replacement is intentionally offline and CLI-only.

The signed-in administrator API uses `GET /api/v1/admin/backups` and `POST` to the same path with JSON, the normal session and `X-Little-Wars: 1`. Actions use `{"action":"create"}`, or `inspect`, `verify`, `mirror` or `recover` with an `id`. For recover, repeat the ID in `confirm`. Pruning requires `{"action":"prune","confirm":"PRUNE"}`. The browser cannot supply filesystem paths, obtain raw archives, read keys or replace the live library. Inspect server logs for detailed failures.

## Policy and key management

`backup configure FILE` replaces the local settings with a JSON object. Omitted properties return to their defaults. `backup settings --json` reads it back. Use absolute paths and a dedicated private directory for each installation. Example policy for a host with independent mounted storage and a separately managed key:

```json
{
  "destination": "/var/lib/alw-points",
  "mirror": "/mnt/offsite/alw",
  "keep": 7,
  "maxAgeSeconds": 86400,
  "requireEncryption": true,
  "requireMirror": true,
  "requireRehearsal": true,
  "beforeSystemUpdate": true
}
```

Defaults are local storage, no mirror, seven verified points on prune, no age limit, no mandatory encryption or mirror and automatic points before game updates. Every full backup includes a restore rehearsal, even if the policy flag is false. A configured mirror is attempted on every create. Copy failure fails the command and leaves the completed local point available.

Use an existing mirror directory separate from the backup repository. Aliases of the same directory and hard links to the local archive do not qualify as copies. Confirm the intended filesystem is actually mounted before invoking ALW, for example using `mountpoint -q /mnt/offsite` on Linux. ALW checks separation and bytes but cannot certify storage independence or remote durability.

```sh
umask 077
little-wars backup keygen /private/host.alwkey
export LW_BACKUP_KEY_FILE=/private/host.alwkey
little-wars backup configure /private/policy.json
little-wars backup settings --json
```

Create the key once, outside the library, repository, web root and mirror. Use private OS permissions, including Windows ACLs. New Unix key and archive files use mode 0600 and private control directories use 0700. Back up the key independently. Losing it makes encrypted archives unrecoverable. Set the key file in the server environment **and** the scheduler for unattended operations. Passing `--key-file FILE` overrides the environment for one invocation. Supplying a key enables encryption. Requiring encryption without a usable key fails before publishing anything. Keep previous keys for older points. Never pass key contents on the command line. Use disk encryption for the live library, temporary files, recovered copies and rollback generations.

## Automation

All commands start with `little-wars backup`. Use `--help` on a command for its supported arguments. No prompt or web login is needed. Paths are relative to the caller unless specified otherwise.

| Command | Result |
| --- | --- |
| `capabilities` | Supported format, profiles, encryption, host version and build |
| `settings`, `configure FILE`, `keygen FILE` | Read policy, replace it or create a new key without overwriting |
| `create full` | Take a snapshot, verify, rehearse and optionally replicate |
| `list`, `status [--max-age-seconds N]` | Catalog, or health with last operation, switch state, rollback IDs and catalog |
| `inspect ID_OR_FILE` | Validate and return the full manifest and archive SHA-256 |
| `verify ID_OR_FILE` | Verify and rehearse. Using a catalog ID refreshes its verification record |
| `mirror ID [--mirror DIR]` | Recheck a local point and copy it without overwriting conflicting bytes |
| `prune`, `prune --apply` | Preview, then explicitly apply count-based retention |
| `restore ID_OR_FILE` | Verified preview, or use an explicit recovery mode below |
| `rollback ID --replace --confirm` | Recover a saved pre-replacement generation offline |
| `recover-switch` | Undo an incomplete switch offline. Safe to repeat |

With `--json` each invocation returns one JSON object on stdout. Parse `api` before interpreting fields. Exit 0 means success, 1 an operational, validation or policy failure, 2 a usage error and 3 a conflicting lock. An unhealthy status query can succeed. Check `data.healthy`, `last.state` and `switchPending` separately. Examples with shortened responses:

```json
{"api":1,"command":"create","ok":true,"code":0,"data":{"id":"…","version":"0.1.23","sha256":"…","verified":true,"encrypted":true,"mirrored":true,"rehearsed":true}}
{"api":1,"command":"verify","ok":false,"code":1,"error":"Manifest checksum mismatch"}
```

Create and verify return the ID, filename, archive size and digest, instance, timestamp, reason, version, verification flags and ALW summary. Reasons are `manual`, `scheduled`, `upgrade`, `system` and `import`. The catalog records the last completed checks. After a database schema change, create a fresh recovery point. Older verification records do not count toward health or retention and their files are left in place. Health considers the local instance, recorded verification, file size and modification time, required encryption and mirror state, failed or pending work and interrupted switches. Run verify regularly to recheck hashes and the key. A failed local publication may have no new ID. After a partial success, use list and status to find the retained file, correct the cause and retry verification or mirroring.

Set `maxAgeSeconds` to a positive integer or omit it to disable the deadline. `status --max-age-seconds` overrides it for one query. Health measures `ageSeconds` from creation of the newest verified point meeting the installation policy. Reverification does not reset its age. With a deadline, a missing or overdue point sets `stale` to true and `healthy` to false. For an automated check with jq, require a successful command and a healthy response.

```sh
report=$(little-wars backup status --max-age-seconds 86400 --json) || exit 1
printf '%s\n' "$report" | jq -e '.api == 1 and .ok and .data.healthy'
```

When a create request fails after publication, `retainedId` in the error response and `last.detail.retainedId` in status identify the surviving point. A nonzero exit still blocks the deployment.

A scheduler can run this Linux shell script from cron, for example `15 2 * * * /private/alw-daily`. Use the service account and absolute binary path appropriate for the installation. No ALW scheduler runs in the background.

```sh
#!/bin/sh
set -eu
umask 077
export LW_DATA_DIR=/var/lib/alw
export LW_BACKUP_KEY_FILE=/private/host.alwkey
mountpoint -q /mnt/offsite
/usr/local/bin/little-wars backup create full --reason scheduled --require-encryption --require-mirror --require-rehearsal --json
/usr/local/bin/little-wars backup prune --apply --json
```

Pruning checks candidate archives again before deleting any, keeps at least one verified point for this instance and skips uncatalogued or changed files. It never deletes mirror copies, recovered directories or rollback generations. Keep upgrade points independently until the deployment is accepted. Storage use grows until pruning is run.

Before changing binaries, suspend edits and run this **with the old binary**, its settings and key. Retain the resulting ID, archive digest and deployed image digest together. Stop the deployment on any failure.

```sh
set -eu
little-wars backup create full --reason upgrade \
  --require-encryption --require-mirror --require-rehearsal --json
```

Use `--reason system` for game upgrades. By default the server captures a point before installing a newer version of an existing game, under the same lock as installation and automatic migrations. When reinstalling the current version, ALW first repairs missing files and then captures a point if any saved armies need migration. A failed point blocks migration. Initial installs and repairs with no pending armies need no point. To manage all game points externally, explicitly configure `beforeSystemUpdate: false`.

## Recovery and rollback

Use a matching host version, especially across database upgrades. Keep the original library and its matching binary until recovery has been independently verified.

```sh
little-wars backup verify "$archive" --json
little-wars backup restore "$archive" --json
little-wars backup restore "$archive" --to /private/empty-library --json
```

The destination must be empty or new. Use a separate private path. With an external file on a fresh machine, set `--data-dir` to a separate writable scratch library for the command. A separately recovered installation gets its own backup identity. Start the matching host with the recovered directory and a loopback address, sign in again, open a saved army and compare revisions, installed games and artwork. Restored sessions and outstanding player invitations are cleared. Create new links for players who have not yet joined.

For replacement, stop **all** server processes and other writers, including the Windows tray. Keep the data mount in place. Run these separately, saving the reported `rollbackId` before restarting.

```sh
little-wars backup restore "$archive" --replace --confirm --json
# Only to reverse that replacement, with the server stopped again
little-wars backup rollback "$rollbackId" --replace --confirm --json
```

Replacement preserves the target's control directory, backup settings, installation identity and repository. The old SQLite files, sidecars and modules move to `.alw-control/rollback/<id>/`. Rollback validates a fresh snapshot of that saved generation and preserves the displaced generation in turn. It works from the local generation even when the backup repository, mirror, policy file or key is unavailable. Damaged originals may require a different verified point. Never delete these directories while a switch is pending.

An interrupted operation can leave `last.state` set to `pending`. An active operation holds an OS lock. After a crash the next staging operation removes abandoned private stages and the next upload cleans that installation's partial files. A completed file missing a catalog record appears unverified. Run `verify ID`. A journaled replacement is reversed by `recover-switch` or at server startup before SQLite opens. If recovery fails, preserve all files and the journal for investigation.

An interrupted first restore leaves `.alw-control/incomplete.json` in the target. Startup stays blocked across restarts to prevent creation of a blank installation. While a switch or first restore is pending, `status` returns a reduced response with `healthy: false`, `switchPending: true` and `recoveryIncomplete`. Run `backup recover-switch` against the stopped target to unwind any journal. From the source library retry `restore ... --to` with the same target if only `.alw-control` remains, or choose a new empty directory. A successful retry clears the marker.

### Older Windows ZIPs

Earlier tray backups were stopped-library ZIPs without a manifest. Keep the original ZIP untouched. Extract a **trusted** legacy ZIP to a new private empty directory using a safe ZIP tool. Check for `library.sqlite` at the root, all sidecars and `modules/`. Use the matching original host offline to verify the library, then upgrade a copy following the supported migration path. Run `backup create full --reason import` with the new host and verify it. Treat old session records as live until restoring from the new archive. A single-army JSON download is a separate import format.

## Docker

Use the same volume and UID 10001 as the host. Inside the container `/data` is the library. For online operations use the running image:

```sh
docker compose exec -T alw little-wars --version
docker compose exec -T alw little-wars backup create full --reason upgrade --json
docker compose exec -T alw little-wars backup verify "$id" --json
```

A default local point shares the volume's failure domain. Mount a private persistent mirror and a separate read-only key file for offsite copies. Pass the key file path through `LW_BACKUP_KEY_FILE` in your Compose override. For offline recovery pin the matching image first and keep the server stopped. Mount an additional **empty**, writable directory at `/restore` for a separate recovery.

```sh
docker compose stop alw
docker compose run --rm -T -v "$empty:/restore" alw backup restore "$id" --to /restore --json
# Only for replacing the mounted library after verification
docker compose run --rm -T alw backup restore "$id" --replace --confirm --json
docker compose up -d --wait alw
```

## Format 1

The filename is `<uuid>.alwbackup.zip` or `<uuid>.alwbackup.zip.enc`. ZIP root files are `manifest.json` (UTF-8), `manifest.sha256` (64 lowercase hex characters over the exact manifest bytes), `library.sqlite` and `modules/<release-digest>/<registered path>`. No WAL file is needed in the archive. [SQLite VACUUM INTO](https://www.sqlite.org/lang_vacuum.html) captures committed WAL changes in one consistent snapshot. The operation lock prevents registry publication, removal and migrations while registered files are checked and copied. Use the same lock-aware host for online capture. Stop older binaries and external writers first.

Common manifest fields are `format` (1), `app` (`the-art-of-little-wars`), `instance`, `id`, `created` (UTC), `reason`, `profile` (`full`), `version`, `build`, `schema` (SHA-256 over compact JSON of ordered applied migration numbers and checksum byte arrays), `dependencies` (empty) and `files`. Each file has `path`, `size`, `hash` (SHA-256) and `from` (`archive`). The separate `alw` object records host API, game IDs, versions, epochs, digests, enablement and aggregate counts. Future differential readers would need a verified base identity and dependency-aware retention. This reader rejects unsupported profiles, dependencies, foreign applications, newer versions, incompatible migration history and unsafe or unregistered paths.

Limits are 16 GiB expanded, 200,000 payload files and a 32 MiB manifest. Allow space for the archive, private staging, decryption, any retained generation and SQLite work files. Each full verification extracts privately, checks hashes, SQLite integrity, foreign keys, current revisions, release identities and registry inventories, invokes the host migration validator, clears sessions in staging and reopens the database. No game code is run during verification. The test suite separately starts a recovered host and reopens saved armies.

Encryption uses a 32-byte random key stored as hex. The binary envelope starts with ASCII `ALWBAK1` and LF, a random 32-byte salt and the ZIP length as a big-endian u64. HKDF-SHA-256 derives a per-archive 32-byte key with the magic bytes as info. Each 1 MiB plaintext chunk (last may be shorter) uses ring AES-256-GCM with a 96-bit big-endian zero-based chunk index as nonce, magic plus encoded length as associated data, and a trailing 16-byte tag. The reader authenticates each chunk and rejects truncation and trailing data. Plain SHA-256 checks detect corruption but cannot establish who created an unencrypted archive. Always use trusted sources.
