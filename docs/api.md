# Host API 1

All paths below are relative to `api/v1/`. Responses are JSON unless noted. Use the same origin as the web client. Mutations require `X-Little-Wars: 1`. Send `Content-Type: application/json` except for raw package uploads. A sign-in sets an HttpOnly `lw_session` cookie with a fixed expiry. The client also sends `X-Account-ID` so a stale tab cannot act under a newly signed-in account. The session determines both identity and permissions.

## Accounts

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `health` | Check SQLite and return `status`, `hostApi`, `version`, `build` (source commit or `unknown`) and `arch` (Rust target architecture) |
| GET | `admin/backups` | Administrator-only recovery point summaries and health |
| POST | `admin/backups` | Administrator-only [backup operations](backups.md#administration) on catalog IDs |
| GET | `session` | Return `account` or null, plus `needsSetup` |
| POST | `setup` | Create the first administrator once, sign in and return the account |
| POST | `login` | Start a new session and return the account |
| POST | `logout` | Revoke the current session and clear the cookie, returning 204 |
| GET | `admin/accounts` | List accounts with display names, emails, sign-in names, IDs and roles for administrators |
| POST | `admin/accounts` | Create a player and return 201 without changing the administrator session |
| POST | `admin/invitations` | Send `{email}` to create a 48-hour invitation or `{email, replaceId}` to replace the matching active link. Duplicate creation and stale replacements return 409. Returns 201 with `{invitation, token}`. |
| GET | `admin/invitations` | List active invitations with ID, email and `expiresAt` in Unix milliseconds. |
| DELETE | `admin/invitations/{id}` | Revoke the specified invitation. Returns 409 if it is no longer active. |
| POST | `invitations/preview` | Send `{token}` for the invited email without consuming the invitation. |
| POST | `invitations/accept` | Send `{token, displayName, password}` while signed out. Creates the player at the invited email and signs them in. |

Share the token only in the URL fragment of `./?join#<token>`. Only its hash is stored. Invalid, expired, revoked or redeemed invitations return 410. Replacing a link invalidates the previous one. Pending invitations are cleared on backup recovery.

The web interface uses invitations. The existing direct creation endpoint remains available for administrators. Send `displayName`, `email` and `password` to create a player directly. The first administrator may omit email. Display names accept 2–48 characters including spaces and may repeat. For older clients, creation accepts `username` as an alias for `displayName`. Player creation still requires email.

Send `username` and `password` to sign in. Use the email address when supplied, otherwise the administrator’s display name or an existing account’s original username. Sign-in names are unique and ignore ASCII case. Account responses include `id`, `role`, `displayName`, `email` (nullable) and `username` (the sign-in name). Existing accounts keep their sign-in names as display names and have no email. The host does not send or verify mail.

New passwords require at least 15 characters and at most 512 UTF-8 bytes. The server stores Argon2id password hashes and a hash of each random session token. Concurrent password work is bounded. Repeated failed attempts for one username can return 429.

## Game releases

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `systems` | List enabled releases, including older versions for pinned lists |
| GET | `systems/{id}/history` | Return version and plain-text notes, newest first, including retired versions |
| GET | `admin/releases/{digest}/progress` | Return aggregate progress for this installation or null |
| GET | `assets/{digest}/{path}` | Read an inventoried public asset of an enabled release after checking its hash |
| GET | `admin/releases` | Include disabled releases and saved package sources |
| POST | `admin/releases/check` | Validate a package without publishing. Return `manifest`, `digest`, `installedVersion` (highest installed or null), `installed` (exact archive), `enabled` (state after installation), `newer`, `automatic`, `listCount` and `archivedCount`. |
| POST | `admin/releases` | Install and enable a new release. Reinstalling identical bytes repairs files and preserves the enabled state. |
| PUT | `admin/releases/{digest}` | Supply `{"action":"enable"}` or `{"action":"disable"}` |
| DELETE | `admin/releases/{digest}` | Remove a disabled, unreferenced release, returning 204 |

Release records contain `manifest`, `digest`, `assetBase`, `enabled`, `available` and `installedAt` in Unix seconds. Since 0.1.2 both registries also return booleans `hasCard` and `hasBanner` for inventory entries `assets/library/card.jpg` and `assets/library/banner.jpg`. Resolve these like any release asset. Older hosts may omit both flags. ALW 0.1.14 reports `hasListLogo` and `hasDarkListLogo` for the optional finished artwork in `assets/library/list-logo.png` and `assets/library/list-logo-dark.png`. The optional `badges` array lists SVG paths relative to `assetBase` for army list rows. Administrator responses can also include `sourceUrl` or `sourceFile` (basename only). Both registries group by system ID and sort each game by descending manifest `epoch` (default 0), then descending semantic version, using installation order to break ties. Resolve `assetBase` against the API root and append a manifest path. The inventory and manifest cannot be requested as assets. Check the [SDK guide](../sdk/README.md) for package limits and trust assumptions.

Both package POSTs take raw `.lwmod` bytes with optional `?file=game.lwmod`, or JSON such as `{"url":"https://example.org/game.lwmod"}`. The server downloads up to 24 MiB within 30 seconds, following up to five redirects. Each destination must use public HTTPS without credentials unless explicitly configured as the [local package origin](../README.md#configuration). Installation saves the original URL. To check again, send that URL to the check endpoint.

The host retains the most recent validated preview for up to five minutes. When confirming with `expected`, it rechecks the staged files and current registry. For URL installs it can reuse the preview without transferring the archive again when the original URL and final destination match and the server confirms the same strong ETag. Otherwise it checks the downloaded bytes. A local file is still uploaded on confirmation.

Pass `?update=<installed digest>` to both requests to require the same system ID. Check reports whether the candidate outranks the highest installed version, including disabled versions. Install rejects equal or older versions in update mode. Build metadata does not affect precedence. Include `expected=<preview digest>` on confirmation to reject any change between check and install. A missing update target, mismatched ID, conflicting archive or stale confirmation returns 409.

## Private rosters

Every lookup filters on the signed-in owner, including administrator requests. Foreign and unknown IDs return 404. JSON requests are limited to 2 MiB. Each document must be an object up to 1 MiB when encoded compactly. Summaries use a nonblank name up to 512 bytes, a description up to 2,048 bytes and optional count, status, cost, `accent` and `subsystem` fields. ALW 0.1.9 accepts an accent in `#RRGGBB` format. ALW 0.1.19 accepts a nonblank subsystem title up to 96 UTF-8 bytes without control characters and lists available PNG paths in the release's `subsystemLogos` field. Omit unsupported fields when writing to earlier servers. See the [client types](../client/src/api.ts).

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `rosters` | List saved summaries with their exact release references |
| POST | `rosters` | Create a list and return 201 with a fresh host ID and revision 1 |
| GET | `rosters/{id}` | Read the current document, summary, release, revision and update time |
| PUT | `rosters/{id}` | Replace `document` and `summary` on the stored release |
| DELETE | `rosters/{id}` | Permanently remove the owned list, revisions and update notices using `If-Match`. Returns 204. |
| POST | `rosters/{id}/migrate` | Move an active list forward in place and append one update report |
| GET | `rosters/{id}/updates` | List unread reports as `{revision, report: {from, to, changes}}` entries, oldest first |
| POST | `rosters/{id}/updates` | Acknowledge one displayed report with `{"revision":2}`. Returns 204 even if already seen. |
| GET | `rosters/{id}/history` | List the current and up to ten prior revision summaries, newest first |
| POST | `rosters/{id}/restore` | Supply a retained revision, for example `{"revision":3}`, to append it as a new head. Restoring across a system update returns 409. |
| GET | `rosters/{id}/backup` | Download the [portable JSON](../sdk/backup.schema.json) even if the release is disabled |

Creation requires `releaseDigest`, `document` and `summary`. The optional `source` defaults to `new` and requires the newest enabled, available version. A `copy` or `backup` can target any enabled, available release. These labels describe the workflow. They are client supplied. The host isolates game code in a worker when upgrading lists.

Starting in 0.1.15 the host returns all previously archived lists to the library. The archive PATCH operation is retired. Legacy archive flags and counts remain false or zero for compatibility. Deletion requires the current revision even when the game release is unavailable. It returns 404 for missing or unowned lists, 428 for a missing precondition and 412 for a stale revision. Existing external copies are unaffected.

A successful list revision returns `id`, `revision` and `updatedAt` in Unix milliseconds. The item read and successful revision writes also return a quoted revision ETag. Existing list changes require the exact `If-Match` value, including quotes. Saving and restoring use one transaction to compare, append, advance the head and prune history.

### Automatic list updates

Installation runs migrations when the highest installed version is enabled and supports `auto-migrate`, including on a repair. A disabled target stays disabled during repair and returns `automatic: false` and zero lists in the preview. Enable it and reinstall to retry. The optional `migration` response field and the administrator progress endpoint report `digest`, `total`, `archived`, `completed`, `failed` and `done`. Completed includes failures. An accepted update continues if its HTTP connection closes. Reinstall the current release after an interruption to resume remaining lists.

An update keeps earlier releases available for browser draft recovery. Only an administrator can remove a disabled release with no saved list references. Local drafts are invisible to the server.

The host processes lists in groups by source release. Up to four worker processes share the work, limited by CPU availability, list count and a 64 MiB budget for copies of scripts and catalogs, with at least one worker per nonempty group. Each process caches verified script sources on import and receives both catalogs once. Each rules invocation uses a fresh JavaScript runtime. Completion order can vary. Host logs include download, validation and migration times in milliseconds, peak worker count and process starts.

Each successful migration checks the source digest and revision, updates the document, summary, schema and release in one transaction and preserves `createdVersion`. Older history remains view-only. History includes `migration: {from, to, changes}`. The older owner-only `rosters/{id}/migrate` route remains available for API compatibility. The current browser only reads the saved list on open.

The same transaction stores nonempty reports as unread until acknowledged, independently of history pruning. After the active editor displays the dialog, acknowledge each displayed revision separately. Acknowledgement requires no `If-Match` and leaves the list revision and history unchanged. An interrupted session can retrieve outstanding reports on the next open.

## Error handling

Handler errors include a short `error` message. Request extraction and size errors may be plain text. Use the HTTP code to decide how to recover.

| Code | Expected recovery |
| --- | --- |
| 401 or 403 | Sign in again or use an account with the required role |
| 404 | Check ownership, release, path or retained revision |
| 409 | Refresh the registry, restore missing files, or resolve a duplicate ID and version |
| 412 | Keep the local document and offer reload, export or save as copy |
| 413, 415 or 422 | Correct payload size, type or format |
| 428 | Supply the current quoted revision |
| 429 | Pause login attempts and retry later |
| 502 | Check the download link or upload the local package |
