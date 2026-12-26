# The Art of Little Wars

A self-hosted army builder for tabletop wargames. Each player has a private library. The Rust host starts with zero games. Install a game as a versioned `.lwmod` package to add its rules, catalog, editor, art and print layout without rebuilding the application.

H. G. Wells’s [Little Wars](modules/little-wars/README.md) is the only game included in this repository. The demo installs it through the same package checker as an administrator upload.

## Try the demo

If you have a packaged build, extract the **demo** ZIP and run `Start.cmd` on Windows or `sh start.sh` on Unix. Keep the terminal open. The archive includes the native server and compiled web client.

To run from source, install Git, a current stable Rust toolchain with its native build tools and Node.js 22.18 or later. On Windows use the MSVC toolchain with C++ build tools.

```sh
git clone https://github.com/tpskowski/the-art-of-little-wars.git
cd the-art-of-little-wars
npm ci
npm run demo
```

1. Open [the local site](http://127.0.0.1:4370/) and create the first administrator. There are no preset credentials.
2. Choose **New force → Balanced**. Add one cavalry figure. Wait for **Saved** and reload. The force still costs 151½ points.
3. Remove that figure to reach 150. Try **Parade ground**, **View muster sheet** and **Print**. Use **Export JSON** to download your force.
4. In **My library**, use **Import JSON** to review the file and restore it as a separate copy.

Stop the server with Ctrl+C. The next start reuses the database. The demo seeds its package only once, so disabling or removing it is respected on restart.

## Start with no games

Run `npm start` after `npm ci` or launch the **host** ZIP. The regular host and demo use separate default data directories. Each has its own first administrator. Set `LW_DATA_DIR` to use a specific installation.

In **Administration → Accounts**, choose **Add player**. Players can sign in and build lists using the enabled games. Only an administrator sees the package and account controls.

## Opening, editing and saving a roster

The browser runs the game module. The server stores the module files and each player’s saved lists.

![When a roster opens, the server sends the game files and roster to the browser. The browser checks rules locally, then sends the edited roster and its revision back for storage.](docs/diagrams/roster-flow.svg)

For example, adding a cavalry figure to a full 150-point force in *Little Wars* takes it to 151½ points. The editor flags the excess immediately. The player can still save the draft and fix it later.

## Inside the Rust server

One Rust application serves the React client and handles accounts, roster storage and game installation. The components below run in the same process.

![Players and administrators use the Axum API. Account, roster and game-system handlers share SQLite. The game-system handler also reads and writes versioned module files.](docs/diagrams/server-architecture.svg)

**Accounts.** A player signs in to access their own library across devices. The server gets the account and role from the session. Installing or managing game systems requires an administrator account.

**Rosters.** Each list belongs to one account and records the exact game release used to build it. On save, the server checks ownership, document format and revision. If another tab saved first, the editor keeps the local draft and offers to reload, export or save a copy. Only the browser calculates points and checks game rules.

**Storage.** SQLite holds account records, sessions, roster history and the registry of installed releases. The server keeps each release’s files in a separate directory named by its SHA-256 digest. For a full backup, stop the server and copy the entire data directory, including `library.sqlite` and `modules/`. Keep the original `.lwmod` archives for repairs.

**Recovery.** The editor keeps unsaved changes in IndexedDB by account and editing session. If disconnected, keep the tab open and choose **Retry save** when the host returns. If the tab closes, use **Review draft** from the same browser profile. A conflict offers reload, export or a new copy. **Revision history** keeps the current revision and up to ten earlier versions. A restore creates another revision. Archive and unarchive preserve the document.

**Shared devices.** Signing out ends the session. Local recovery data remains in this browser profile until saved or discarded. Use separate browser profiles on shared machines when local drafts need to stay private.

## Adding a game system

1. Build the sample archive with `npm run pack:demo`. It writes `dist/little-wars.lwmod`. For your own package, see the [SDK guide](sdk/README.md).
2. Choose **Administration → Game systems → Install package**. Select and confirm a trusted `.lwmod` file. The server checks paths, sizes, hashes and API compatibility, then registers a disabled release.
3. Choose **Make default** to enable it for new lists. **Enable** alone opens existing lists while keeping the current default. Return to **My library** to select the game.

**Install only packages from trusted authors.** The server never executes game code. The browser runs each installed editor with the privileges of the signed-in user. A checksum checks file integrity. It cannot authenticate the author. Shadow DOM contains styles and provides no security boundary.

Install an update under a new version. Switching the default leaves older lists pinned. A destination module with a migration function can offer a preview and an upgraded copy. **Stop new lists** retires the default. **Disable** also blocks editor and asset access. Players can still read historical summaries and download the saved JSON. Reinstall the identical archive to repair missing files. Removal requires a disabled release with no references, including archived lists.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `LW_ADDR` | `127.0.0.1:4370` | Rust listen address and Vite proxy destination |
| `LW_DATA_DIR` | Data folder shown at startup | SQLite and installed release files |
| `LW_CLIENT_DIR` | `client/dist` | Compiled client directory relative to the working directory |
| `LW_SESSION_SECONDS` | `604800` | Session lifetime in seconds, seven days by default |
| `LW_SECURE_COOKIE` | `0` | Set to `1` or `true` behind HTTPS |

The host uses `the-art-of-little-wars` under `LOCALAPPDATA` on Windows, `XDG_DATA_HOME` when set, or `~/.local/share`. The demo appends `-demo`. Keep the data directory private and outside the served client directory. Run one server process per database.

Complete first setup locally before exposing the site. The binary refuses a non-loopback bind during initial setup. For shared use, terminate TLS at a reverse proxy, enable secure cookies and proxy the client and API together. A subdirectory deployment needs a trailing slash and a proxy that strips the prefix on both routes. See the [HTTP interface](docs/api.md).

## Development and checks

| Command | Result |
| --- | --- |
| `npm run dev` | Start Axum and Vite together. Open the URL Vite prints. |
| `npm run dev:server` and `npm run dev:client` | Run the server and client independently in two terminals |
| `npm run build` | Type-check, build the client and compile the Rust debug binary without a game directory |
| `npm test` | Test the SDK, temporary fixture, save queue, actual HTTP service and Rust account controls |
| `npm run test:demo` | Check the sample rules, editor, player workflow and one-time seed |
| `npm run check` | Build, run the host and demo suites and pack the sample |
| `npm run dist:host` | Produce a host-only ZIP for the build machine’s platform |
| `npm run dist` | Produce both ZIPs and test them from separate clean directories |
| `cargo fmt --all --check` and `cargo clippy --workspace --all-targets -- -D warnings` | Check Rust formatting and lints |

For a compiled checkout, `cargo run --locked` serves the production client after `npm run build:client`. The health endpoint is [`GET /api/v1/health`](http://127.0.0.1:4370/api/v1/health).

The [implementation plan](PLAN.md) records the original scope. [Browser checks](docs/verification.md) cover the interactive scenarios. See the [artwork notes](docs/artwork.md) for the original figures and font licenses. The first release supports a disconnected editor after loading. Full offline startup, real-time collaboration and other game systems remain outside this milestone.

## License

The original project files are available under the [MIT License](LICENSE). Third-party dependencies retain their own licenses. The bundled [Source Serif 4](client/public/Source-Serif-4-LICENSE.txt) and [Source Sans 3](client/public/Source-Sans-3-LICENSE.txt) fonts use the SIL Open Font License 1.1.
