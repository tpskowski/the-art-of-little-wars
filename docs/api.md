# Host API 1

All paths below are relative to `api/v1/`. Responses are JSON unless noted. Use the same origin as the web client. Mutations require `X-Little-Wars: 1`. Send `Content-Type: application/json` except for raw package uploads. A sign-in sets an HttpOnly `lw_session` cookie with a fixed expiry. The client also sends `X-Account-ID` so a stale tab cannot act under a newly signed-in account. The session determines both identity and permissions.

## Accounts

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `health` | Check SQLite connectivity and return `status` and `hostApi` |
| GET | `session` | Return `account` or null, plus `needsSetup` |
| POST | `setup` | Create the first administrator once, sign in and return the account |
| POST | `login` | Start a new session and return the account |
| POST | `logout` | Revoke the current session and clear the cookie, returning 204 |
| GET | `admin/accounts` | List usernames, IDs and roles for administrators |
| POST | `admin/accounts` | Create a player and return 201 without changing the administrator session |

Credentials contain only `username` and `password`. Usernames are case-insensitive and use 2–48 ASCII letters, digits, periods, hyphens or underscores. New passwords require at least 10 characters and at most 512 UTF-8 bytes. The server stores Argon2id password hashes and a hash of each random session token. Concurrent password work is bounded. Repeated failed attempts for one username can return 429.

## Game releases

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `systems` | List enabled releases, including non-default versions for pinned lists |
| GET | `assets/{digest}/{path}` | Read an inventoried public asset of an enabled release after checking its hash |
| GET | `admin/releases` | Include disabled releases |
| POST | `admin/releases` | Upload the raw bytes of one `.lwmod`. New releases start disabled. Re-upload identical bytes to repair files. |
| PUT | `admin/releases/{digest}` | Supply `{"action":"default"}`, `enable`, `retire` or `disable` |
| DELETE | `admin/releases/{digest}` | Remove a disabled, unreferenced release, returning 204 |

Release records contain `manifest`, `digest`, `assetBase`, `enabled`, `isDefault`, `available` and `installedAt` in Unix seconds. Resolve `assetBase` against the API root and append a manifest path. The inventory and manifest cannot be requested as assets. Check the [SDK guide](../sdk/README.md) for package limits and trust assumptions.

## Private rosters

Every lookup filters on the signed-in owner, including administrator requests. Foreign and unknown IDs return 404. JSON requests are limited to 2 MiB. Each document must be an object up to 1 MiB when encoded compactly. Summaries use a nonblank name up to 512 bytes, a description up to 2,048 bytes and optional count, status and cost fields. See the [client types](../client/src/api.ts).

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `rosters` | List active and archived summaries with their exact release references |
| POST | `rosters` | Create a list and return 201 with a fresh host ID and revision 1 |
| GET | `rosters/{id}` | Read the current document, summary, release, revision, archive state and update time |
| PUT | `rosters/{id}` | Replace `document` and `summary` on the stored release |
| PATCH | `rosters/{id}` | Set `{"archived":true}` or `false`, keeping the current document |
| GET | `rosters/{id}/history` | List the current and up to ten prior revision summaries, newest first |
| POST | `rosters/{id}/restore` | Supply a retained revision, for example `{"revision":3}`, to append it as a new head |
| GET | `rosters/{id}/backup` | Download the [portable JSON](../sdk/backup.schema.json) even if the release is disabled |

Creation requires `releaseDigest`, `document` and `summary`. The optional `source` defaults to `new` and requires the current default release. A `copy` or `backup` can target any enabled, available release. These labels describe the workflow. They are client supplied. No game code runs on the server.

A successful write returns `id`, `revision` and `updatedAt` in Unix milliseconds. The item read and successful writes also return a quoted revision ETag. Existing list changes require the exact `If-Match` value, including quotes. Saving, archiving and restoring use one transaction to compare, append, advance the head and prune history.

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
