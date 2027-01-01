# Docker host

Use a current Linux Docker Engine and the Compose plugin. The regular host supports `linux/amd64` and `linux/arm64`. The [Compose example](../compose.yaml) defaults to building the [Dockerfile](../Dockerfile) with BuildKit. You can also run a published release without compiling it.

## Use a published image

Choose a stable [GitHub Release](https://github.com/tpskowski/the-art-of-little-wars/releases) with a `container.json` asset. Follow the [verification steps](releases.md#verify-a-release) to check the metadata, release tag and image provenance. Releases predating container support have no image contract. If an expected asset is missing or verification fails, keep your current version.

The image name is `ghcr.io/tpskowski/the-art-of-little-wars`. A GitHub tag such as `v0.1.23` maps to `0.1.23`. There is no `latest` image. Use the immutable **index** digest from the verified file so Docker can select the native platform.

```sh
jq -r '.image.repository + "@" + .image.digest' container.json
```

Copy the printed reference into your own copy of the Compose example, replacing the `build: .` line under `alw` with the following line using your actual digest.

```yaml
    image: ghcr.io/tpskowski/the-art-of-little-wars@sha256:<64 hexadecimal digits>
```

Run `docker compose config --quiet` and `docker compose pull alw`. Public packages allow anonymous pulls. Private packages require [read access](releases.md#repository-and-package-settings). Continue with the password prompt below on a new installation. For upgrades, change the digest and pull the new image in place of the local build in step 1 of [Upgrades and recovery](#upgrades-and-recovery).

## First start

Keep the same Compose project name and directory for setup, startup and upgrades so all commands use the same named volume. Pick your own administrator display name in place of `keeper`. If building locally, run these commands in the root of a trusted checkout. Skip this build if you already pulled the pinned image.

```sh
docker compose config --quiet
docker compose build --pull alw
```

Run this in **Bash**. The prompts hide your input. The subshell discards both variables on exit. Use a display name of 2–48 characters. Command-line setup leaves email empty, so sign in with that name. Quote names that contain spaces. Choose a unique password of at least 15 characters and at most 512 UTF-8 bytes.

```bash
(
  set +x
  set +a
  unset alw_password alw_repeat
  read -r -s -p 'New administrator password: ' alw_password || exit 1
  printf '\n'
  read -r -s -p 'Repeat password: ' alw_repeat || exit 1
  printf '\n'
  [[ "$alw_password" == "$alw_repeat" ]] || { echo "Passwords differ" >&2; exit 1; }
  printf '%s\n' "$alw_password" | docker compose run --rm -T alw --init-admin keeper
)
```

After **First administrator created**, start the service.

```sh
docker compose up -d --wait alw
docker compose ps
```

Open [ALW on localhost](http://127.0.0.1:4370/), sign in and [install a trusted game package](../README.md#adding-a-game-system). The image contains no games. Only install packages from authors you trust. Editors run with the signed-in user's browser privileges.

The initialization command opens the library, applies the usual SQLite migrations, creates the first account and exits. It never starts an HTTP listener or creates a session. The host checks for an empty account table in the same statement that inserts the administrator. Repeating setup returns an error and leaves existing accounts and passwords intact. For an existing installation, skip initialization.

For a password manager, pipe one UTF-8 line ending at EOF into the same `docker compose run --rm -T alw --init-admin keeper` command. The command accepts a final LF or CRLF and preserves spaces. It rejects a terminal, multiple lines and extra arguments. Keep passwords out of arguments, environment variables, Compose files, build inputs and shell history. [Compose run](https://docs.docker.com/reference/cli/docker/compose/run/) uses the service's volume without publishing its ports.

## Storage and permissions

The executable lives at `/usr/local/bin/little-wars` and the compiled client at `/app/client/dist`. The service runs with a read-only root filesystem and no added privileges. The only required writable mount is **the whole of `/data`**. Use one server per library on local storage that supports SQLite locking and atomic renames.

- `library.sqlite` holds accounts, sessions, rosters, revision history, update notices, settings and the release registry. SQLite can create `-wal` and `-shm` files beside it.
- `modules/` holds installed releases by digest and temporary package staging directories. Keep the original archives separately for repairs. Unsaved browser drafts stay on the player's device.
- The image runs as numeric **UID 10001, GID 10001**. Docker normally populates an empty [named volume](https://docs.docker.com/engine/storage/volumes/) from the image. Leave copy-up enabled. Existing volumes and bind mounts retain their own permissions. ALW never changes their ownership on startup.

For a new Linux bind mount with ordinary rootful Docker, create a private directory first.

```sh
sudo install -d -m 0700 -o 10001 -g 10001 /srv/alw
```

Replace `library:/data` in the service with `/srv/alw:/data`. To choose another non-root identity, set `user: "12345:12345"` on the service and use the corresponding owner and group on the mount. Use the same identity for initialization and operation. There are no PUID or PGID environment overrides. For rootless Docker or user namespaces, use the mapped host IDs. Check SELinux labeling where applicable. The process needs directory traversal, creation, rename and removal rights plus read/write access to existing library files.

## Configuration and networking

| Variable | Image default | Use |
| --- | --- | --- |
| `LW_ADDR` | `0.0.0.0:4370` | Container listen address. Change the host side of the port mapping to use a different local port. |
| `LW_DATA_DIR` | `/data` | Mount the entire library here. If changed, update the mount too. |
| `LW_CLIENT_DIR` | `/app/client/dist` | Compiled assets. Keep separate from the data directory. |
| `LW_SESSION_SECONDS` | `604800` | Positive session lifetime in seconds. |
| `LW_SECURE_COOKIE` | `0` | Set to `1` or `true` for HTTPS. |
| `LW_LOCAL_PACKAGE_ORIGIN` | Unset | Optional exact trusted mirror origin, without a trailing slash. Leave unset for public HTTPS downloads. |

Docker's bridge needs a reachable address inside the container. ALW still refuses a non-loopback bind until setup succeeds. The example publishes HTTP only on the host's IPv4 loopback address. Use a current engine (see Docker's [localhost warning for versions before 28](https://docs.docker.com/engine/network/port-publishing/)). Other containers on the same bridge may reach the service directly. Keep untrusted containers off that network. URL installs need outbound DNS and HTTPS. Local file uploads work without network access to a package host.

For shared access, terminate TLS at a reverse proxy, enable secure cookies and forward both the client and API on one origin. A proxy on the host can use `http://127.0.0.1:4370`. A containerized proxy can share a private network and use `http://alw:4370` with the published port removed. For a subdirectory such as `/club/`, redirect to the trailing slash and strip the prefix from both client and API requests. Allow 24 MiB package uploads and long responses during migrations. Preserve cookies, request headers and ETags. Respect the host's cache controls.

## Health, capacity and shutdown

```sh
docker compose ps
docker compose exec -T alw little-wars --healthcheck
docker compose logs --tail=100 alw
```

The built-in probe uses `LW_ADDR` and substitutes loopback for wildcard addresses. It contacts [GET /api/v1/health](api.md#accounts) directly with a three-second timeout and expects HTTP 200 and an OK status from SQLite. The image and example run it every 30 seconds with a five-second limit, a ten-second startup period and three retries. An unhealthy status is diagnostic. The `unless-stopped` restart policy responds to process exits.

Allow room for the server, password hashing, uploads and worker processes. For a small library, 2 CPUs and 1–2 GiB of memory are a starting allocation to measure under load. These are estimates. Each migration worker re-executes the same binary with a 128 MiB QuickJS heap limit, plus process and catalog memory. Up to four workers can run depending on available CPUs and workload. Allow process creation and enough disk space for history, older releases, SQLite's WAL and staging (up to 64 MiB expanded per package). Building Rust from source requires additional memory and disk.

The server receives SIGTERM directly, drains requests and waits for active publication and migrations before closing SQLite. Compose allows two minutes. Let large updates finish before stopping, or increase `stop_grace_period`. If interrupted, reinstall the same current package to retry remaining lists.

## Upgrades and recovery

1. Select a reviewed source revision and build the replacement with `docker compose build --pull alw`. Keep the old image or source revision available.
2. Use the running **old** image to take a [verified recovery point](backups.md#docker) with `docker compose exec -T alw little-wars backup create full --reason upgrade --json`. Stop on error. Retain it outside the volume and stop writes during cutover. Run `docker compose stop alw`. On older hosts without backup support, preserve a full stopped-volume snapshot including all SQLite sidecars and modules.
3. Run `docker compose up -d --wait alw` with the same volume. Startup applies database migrations. Verify sign-in, installed games and a saved list. Host upgrades leave game updates under administrator control.
4. For rollback, stop the server and restore the matching pre-upgrade library and image together. Avoid running older binaries against a newer schema.

Moving from a portable host works the same way. Stop the old host and copy its entire library into the new mount before first startup. Set ownership for the container user and skip administrator setup. SQLx validates previously applied migrations. The host accepts the final LF or CRLF used by different builds of migrations 5 and 6. For other migration mismatches, check the source revision and restore a matching stopped copy. Leave the stored checksums intact.

`docker compose down` retains the named volume. **`docker compose down -v` deletes the library.**

## Troubleshooting

- **First-run refusal or restart loop** — stop the service. Check the project name and volume before initializing. A missing mount can look like a new installation.
- **Permission denied or read-only database** — check the numeric identity, the mount destination, free space and permissions on both the parent directory and files. Keep the library private.
- **Unhealthy or unreachable** — inspect the logs and run the probe inside the container. Check port mappings, `LW_ADDR` and the proxy separately. The probe checks the local API and database, so also check the browser page and module assets.
- **Missing release files** — verify that the correct `modules/` directory was restored alongside SQLite. Reinstall the exact archive to repair its files.

## Building and testing

The [required pull request checks](../.github/workflows/ci.yml) build and test the production OCI archive separately on native Linux AMD64 and ARM64 runners. Both must pass the Docker lifecycle and recovery tests. The release workflow repeats validation after merge and publishes the tested archives.

The Node stage runs `npm ci`, verifies the embedded worker SDK and builds the client once on the build platform. Rust uses `cargo build --locked --release` for each target. The Debian slim runtime includes certificates, runtime libraries, the host, compiled assets and license notices. For a single local image without Compose, run `docker buildx build --load --platform linux/arm64 -t alw:local .` or substitute `linux/amd64`. Use the same writable volume at `/data` for both `docker run --rm -i -v library:/data alw:local --init-admin keeper` with piped input and the long-running service.

With Node.js 22.18+, a local Docker engine and Buildx, run the following from the checkout.

```sh
npm ci
npm run test:docker
# On a builder and engine able to build and run both architectures
ALW_TEST_PLATFORMS=linux/amd64,linux/arm64 npm run test:docker
```

The default tests the engine's native architecture. Each target builds and loads a local image, tests empty and read-only storage, initializes one account, exercises authentication and health, installs synthetic packages, saves and migrates a list, restarts and replaces the container, then verifies persistence and clean shutdown. The suite uses disposable names and loopback ports. It never publishes images. Native runners avoid emulation overhead. Run `npm run check` for the host and demo tests without Docker.
