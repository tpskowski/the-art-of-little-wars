# The Art of Little Wars

A self-hosted army builder for tabletop wargames. Each player has a private library. The Rust host starts with zero games. Install a game as a versioned `.lwmod` package to add its rules, catalog, editor, art and print layout without rebuilding the application.

H. G. Wells’s [Little Wars](modules/little-wars/README.md) is the only game included in this repository. The demo installs it through the same package checker as an administrator upload.

Download the [latest stable release](https://github.com/tpskowski/the-art-of-little-wars/releases/latest) for [Windows setup](#install-on-windows), portable Windows and Linux ZIPs, or the standalone `little-wars-<game-version>.lwmod` package.

## What's new in 0.1.22

Ivory and Umber can now style list editors too. Install the updated game packages from the account menu under Administration. Older packages keep their own palettes.

## Changes in 0.1.21

Use the Home and game tabs to navigate back from a list. Save status, undo, redo and revision history now sit at the foot of the left rail or at the bottom of the editor in layouts without a rail.

## Changes in 0.1.20

In an open list, use the link icon beside your account to preview and copy text for Discord or download a JSON backup. Long lists are split into messages. Check the preview before sharing. The printer icon or Ctrl/Cmd+P opens print options for configurable layouts and text summaries. Choose paper, orientation, margins, colour, text size and spacing. Preferences stay in this browser for each account, game and layout. Choose **Print / Save PDF** in the preview to check page breaks and printer settings in the browser dialog. While the preview is open, the browser menu shows instructions to avoid printing the original roster with different options. Games with only a print stylesheet continue directly to the browser dialog.

## Changes in 0.1.19

**Home** opens directly on the game cards. The top bar adds tabs for the current game and the open list. Administrators can find **Administration** in the account menu at the top right.

Open **Theme** in the account menu to preview **Ivory** (light parchment) or **Umber** (dark parchment). **Follow system appearance** switches between them with your device. Choose **Apply theme** to remember your choice for this account in this browser. Cancel or press Escape to return to your previous theme.

Open a game or **View all lists** to create or import a list. List rows show the date, with the full timestamp on hover. Install Battlefleet Gothic 0.3.2 or Horus Heresy 0.1.33 to see each list’s game type beside its points. The upgrade fills in game types for existing lists.

## Changes in 0.1.18

Saved lists get more time to update when a game has a large catalog. If a package installed but some lists stayed on an earlier version, open **Administration → Game systems → Install package** and select the same latest package again to retry those lists.

## Changes in 0.1.17

Games can offer a choice of game types when you start a list. Select a card to create the list, or close the picker to cancel. Existing lists, copies and imports keep their saved choices.

## Changes in 0.1.16

**New list** opens a blank editor directly when the game is known. On the library page, choose a game in the recent lists filter to start a list for that game. If several games are available and none is selected, choose one to open its editor.

## Changes in 0.1.15

List archiving has been retired. Previously archived lists return to the library automatically. To remove a list, open its game or **View all lists**, select the trash icon and confirm **Delete permanently**. This deletes the list, its revision history and update notices. There is no undo. Download JSON before deleting if you want a separate copy.

## Changes in 0.1.14

Game packages supply finished list logos. ALW centers the images and falls back to the system heading logo or the game name. Install Legions Imperialis 0.1.18, Horus Heresy 0.1.12 and The Old World 0.1.7 to use their dedicated artwork. Battlefleet Gothic uses its existing package logo.

## Changes in 0.1.13

Update Legions Imperialis to 0.1.17 to restore the top gold border on the compact list logo. The full game heading is unchanged.

## Changes in 0.1.12

List logos are centered. The game packages now supply any cropping and light-theme adjustments. Update Horus Heresy to 0.1.11, Legions Imperialis to 0.1.16 and The Old World to 0.1.6 to keep their compact list appearance. Battlefleet Gothic needs no update.

## Changes in 0.1.11

Recent lists and the all-games list use each system’s logo. Hover over the logo to see the full name. The Legions Imperialis list logo shows just the lower plaque, while the game page keeps the full artwork. If a logo is missing or cannot load, the system name appears in its place.

## Changes in 0.1.10

Recent and saved army rows use a colored stripe for the primary legion. Update Horus Heresy to 0.1.10 for allied faction symbols after the main legion. Update Legions Imperialis to 0.1.15 for colors based on the legion with the most points in primary formations. Armies without a primary legion keep the default background.

## Changes in 0.1.8

Recent and saved lists show legion symbols after the army name, with dark symbols on light backgrounds and light symbols in dark mode. Allegiance stays in the editor. Update Legions Imperialis to 0.1.14 to rank legions by their combined points, highest first. Rows show current points without the points limit, game data version or validity flags.

## Automated releases

Pull requests into `main` must pass [ALW pre-merge](.github/workflows/ci.yml), including Windows packaging and Docker recovery tests on native Linux AMD64 and ARM64 runners. Each merge starts the [Release workflow](.github/workflows/release.yml). It repeats validation on the merged commit, verifies the image in GHCR and publishes a stable GitHub Release with generated notes, SHA-256 checksums and `container.json`. See the [release guide](docs/releases.md) for version numbers, provenance and recovery.

## Install on Windows

Choose the **x64** installer for AMD or Intel PCs, or **arm64** for Windows on Arm. The per-user installer adds a Start menu shortcut. Desktop and sign-in shortcuts are optional. Launch **The Art of Little Wars** to start the server and open the local site. Create the first administrator and [install a game](#adding-a-game-system).

Closing the browser leaves the server running. Double-click the soldier icon in the system tray to return. Right-click for backups, GitHub release checks or **Exit and stop server**. See the [Windows guide](docs/windows.md) for storage, upgrades and build instructions.

## Run with Docker

Use the [verified image digest](docs/docker.md#use-a-published-image) from a stable release's `container.json`, or build the regular host from this checkout. The GHCR image is `ghcr.io/tpskowski/the-art-of-little-wars` for Linux amd64 and arm64. A release such as `v0.1.23` uses image tag `0.1.23`.

Follow the [Docker setup guide](docs/docker.md#first-start) to create the first administrator before starting [Compose](compose.yaml). The one-time command reads the password from a pipe. The service publishes only to `127.0.0.1:4370`, stores the entire library under `/data` and starts with no game systems.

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
2. Open **Little Wars** and choose **New force**. Add one cavalry figure. Wait for **Saved** and reload. The force still costs 1½ points.
3. Add some infantry. Try **Parade ground**, **View muster sheet** and **Print**. Use **Export JSON** to download your force.
4. Select the **Little Wars** tab, then use **Import JSON** to review the file and restore it as a separate copy.

Stop the server with Ctrl+C. The next start reuses the database. The demo seeds its package only once, so disabling or removing it is respected on restart.

## Start with no games

Run `npm start` after `npm ci` or launch the **host** ZIP. The regular host and demo use separate default data directories. Each has its own first administrator. Set `LW_DATA_DIR` to use a specific installation.

## Invite a player

From the account menu open **Administration → Accounts → Invite player**. Enter their email and choose **Create invitation link**. Copy the link before closing the dialog and send it privately. The app does not send email. Anyone holding the link can use it once in the next 48 hours. The player chooses a display name and a password of at least 15 characters and is signed in immediately. For later sign-ins they use the invited email.

Creating another invitation for the same email leaves the current link intact. Under **Pending invitations**, choose **Replace link** to invalidate a lost link or **Revoke** to cancel it. Restoring a backup clears pending invitations.

Create links from the address players use to reach this library. The [Windows tray](docs/windows.md) and localhost links work only on the same computer. For other devices, run the portable host or Docker behind a shared HTTPS address and open that address before inviting players.

## Finding a game or list

From version 0.1.2, each game package supplies its own [library artwork](docs/artwork.md#library-covers). Older games display a generic cover and their title until you [update the game](#updating-a-game). Keep the original downloads for backup imports. Updating the host alone leaves game packages and saved lists unchanged.

**Home** adds rows of cards as you install more game systems. **Recent lists** shows up to ten recently edited lists. Choose a game in the dropdown to see its ten latest lists or choose **All games** to see the whole library’s recent activity. Open a card to search, create, import or delete lists for that game. Choose **View all lists** to search across games. Lists from disabled games remain available for recovery.

Bookmark a system at its manifest ID. For example, the package built in `alw-battlefleet-gothic` opens at `/battlefleet-gothic`. A host mounted at `/club/` serves the same game at `/club/battlefleet-gothic`. A bookmark opens the signed-in player's own library.

See the library on [desktop](docs/mockups/systems.jpg), [tablet](docs/mockups/systems-tablet.jpg) and [phone](docs/mockups/systems-mobile.jpg). The [filtered library](docs/mockups/systems-filtered.jpg) shows the three recent Little Wars forces. Open the [Little Wars page](docs/mockups/little-wars.jpg), [fleet page](docs/mockups/battlefleet-gothic.jpg) or [phone fleet page](docs/mockups/fleet-mobile.jpg) to see the system controls. These previews use disposable libraries and sample lists.

## Opening, editing and saving a roster

The browser runs the game module. The server stores the module files and each player’s saved lists.

![When a roster opens, the server sends the game files and roster to the browser. The browser checks rules locally, then sends the edited roster and its revision back for storage.](docs/diagrams/roster-flow.svg)

For example, adding a cavalry figure to a full 150-point force in *Little Wars* takes it to 151½ points. The editor flags the excess immediately. The player can still save the draft and fix it later.

## Inside the Rust server

One Rust application serves the React client and handles accounts, roster storage and game installation. The components below run in the same process.

![Players and administrators use the Axum API. Account, roster and game-system handlers share SQLite. The game-system handler also reads and writes versioned module files.](docs/diagrams/server-architecture.svg)

**Accounts.** A player signs in to access their own library across devices. The server gets the account and role from the session. Installing or managing game systems requires an administrator account.

**Rosters.** Each list belongs to one account and records the exact game release used to build it. On save, the server checks ownership, document format and revision. If another tab saved first, the editor keeps the local draft and offers to reload, export or save a copy. The browser runs the rules during editing. During installation a separate worker uses those rules to update private lists.

**Storage and recovery.** SQLite holds accounts, sessions, revision history and the release registry. Each game’s files live under its SHA-256 digest. Use **Administration → Backups** or `little-wars backup create full` for an online recovery point. ALW verifies the archive and rehearses recovery on an isolated copy. Take a point with `--reason upgrade` before changing host versions. Keep a separate offsite copy, its key and the original `.lwmod` downloads. See [Backups and recovery](docs/backups.md) for encryption, scheduling and rollback.

Use `little-wars --version` or `GET /api/v1/health` to identify the installed host and build.

**Recovery.** The editor keeps unsaved changes in IndexedDB by account and editing session. If disconnected, keep the tab open and choose **Retry save** when the host returns. If the tab closes, use **Review draft** from the same browser profile. A conflict offers reload, export or a new copy. **Revision history** keeps the current revision and up to ten earlier versions. A restore creates another revision.

**Shared devices.** Signing out ends the session. Local recovery data remains in this browser profile until saved or discarded. Use separate browser profiles on shared machines when local drafts need to stay private.

## Adding a game system

1. Build the sample archive with `npm run pack:demo`. It writes `dist/little-wars.lwmod`. For your own package, see the [SDK guide](sdk/README.md).
2. Choose **Administration → Game systems → Install package**. Browse for a trusted `.lwmod` file or paste a direct public HTTPS download link and choose **Check package**. The server checks paths, sizes, hashes and API compatibility.
3. Review the game, version and SHA-256 digest, then confirm **Install package**. New releases are enabled immediately. Return to **Home** and open a game to start a list.

**Install only packages from trusted authors.** Updates run game rules in isolated workers with access to one list at a time. The browser runs each installed editor with the privileges of the signed-in user. A checksum checks file integrity. It cannot authenticate the author. Shadow DOM contains styles and provides no security boundary.

### Updating a game

Install **host 0.1.4 or later** before installing packages with version history. Keep the original downloads if you may need to import old JSON backups.

Choose **Update** beside the latest installed version. The host checks the original URL, including any redirects. Use a stable link that serves the latest package. A version-specific link will keep returning that version. Use public links without secrets because the server stores the link for administrators. For a file install, supported browsers can reopen the same file with your permission. You can always browse for a replacement or enter another URL, including for releases installed before source tracking.

Review the version, digest and number of lists to update. Choose **Install update**. The package must have the same game ID and a higher semantic version within its numbering sequence. Host 0.1.6 also supports an explicit numbering reset, such as Battlefleet Gothic 1.0.4 to 0.1.5. For games supporting automatic updates, a progress bar tracks lists across all accounts. The host preserves selections and updates points and validity. A separate edition uses a different game ID.

Earlier packages stay installed so players can recover unsaved drafts on other devices. Before disabling or removing an earlier package, check that everyone has saved their edits. The host cannot see browser drafts. If the latest release is disabled, enable it before retrying list updates.

If a list fails to convert or someone saves during conversion, it stays on its earlier release. Fix the cause and select the same current package again to retry any remaining lists. A missing original package can be repaired by installing its exact archive. A failed conversion never deletes a list. In the library, you can download the JSON or choose **Delete** and confirm permanent deletion of the list and its revisions.

Open **Version history** on the game page to see release notes. **Revision history** inside the editor shows the creation and current versions. For lists saved before 0.1.4, the earliest release still recorded is used if older history has expired.

If your selections are affected, **List updated** shows the changes once. This includes profile changes even when points stay the same. Otherwise the editor opens quietly. You can still edit and save an invalid list. Choose **Review issues** to see what needs fixing. The update is one-way and creates no extra copy. **Revision history** keeps the report for the usual history period. Edits from before the update cannot be restored over newer rules.

If you close the editor before the message appears, it will appear the next time you open the list. A lost connection while the editor marks it as seen can cause the message to repeat. The update itself only happens once.

Older packages without automatic migration continue to open lists under their original rules. Some offer the older **Preview upgrade** action to create a separate copy.

**Disable** blocks that version’s editor and assets. If another version remains enabled, players can still use it. Players can read historical summaries and download the saved JSON. Reinstall the identical archive to repair missing files without changing its enabled state. Removal requires a disabled release with no saved list references.

## Developing a game system

After `npm ci`, follow the [module walkthrough](sdk/docs/GETTING_STARTED.md) to create a planning repository or an editable starter. Run these commands from the host root with a new destination.

```sh
npm run module:create -- --id river-guard --title "River Guard" --destination ../alw-river-guard --plan-only
npm run module:check -- ../alw-river-guard
```

Use `--starter` instead of `--plan-only` for a working name editor and release tooling. The [module standard](sdk/docs/MODULE_STANDARD.md) covers shared conventions, [porting](sdk/docs/PORTING.md), [testing](sdk/docs/TESTING.md) and [distribution](sdk/docs/RELEASING.md). The checker reads local files without executing the target's code.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `LW_ADDR` | `127.0.0.1:4370` | Rust listen address and Vite proxy destination |
| `LW_DATA_DIR` | Data folder shown at startup | SQLite and installed release files |
| `LW_CLIENT_DIR` | `client/dist` | Compiled client directory relative to the working directory |
| `LW_SESSION_SECONDS` | `604800` | Session lifetime in seconds, seven days by default |
| `LW_SECURE_COOKIE` | `0` | Set to `1` or `true` behind HTTPS |
| `LW_LOCAL_PACKAGE_ORIGIN` | Unset | Optionally allow one trusted package server on a private network. Supply an exact origin such as `http://127.0.0.1:8080` without a trailing slash. |

The host uses `the-art-of-little-wars` under `LOCALAPPDATA` on Windows, `XDG_DATA_HOME` when set, or `~/.local/share`. The demo appends `-demo`. Keep the data directory private and outside the served client directory. Run one server process per database.

Complete first setup locally before exposing the site. The binary refuses a non-loopback bind during initial setup. For shared use, terminate TLS at a reverse proxy, enable secure cookies and proxy the client and API together. A subdirectory deployment needs a trailing slash and a proxy that strips the prefix on both routes. See the [HTTP interface](docs/api.md).

## Development and checks

| Command | Result |
| --- | --- |
| `npm run dev` | Start Axum and Vite together. Open the URL Vite prints. |
| `npm run dev:server` and `npm run dev:client` | Run the server and client independently in two terminals |
| `npm run build` | Type-check, build the client and compile the Rust debug binary without a game directory |
| `npm test` | Test the SDK, temporary fixture, save queue, actual HTTP service and Rust account controls |
| `npm run test:modules` | Test module generation, static checks and release retention using a prebuilt debug host |
| `npm run test:print` | Check print controls and multi-page PDF output in headless Chrome or Chromium. Set `CHROME_BIN` if the browser is outside the usual locations. |
| `npm run test:demo` | Check the sample rules, editor, player workflow and one-time seed |
| `npm run test:docker` | Build and test the production image on a local Linux Docker engine using a disposable library |
| `npm run check` | Build, run the host and demo suites and pack the sample |
| `npm run dist:host` | Produce a host-only ZIP for the build machine’s platform |
| `npm run dist` | Produce both ZIPs and test them from separate clean directories |
| `npm run dist:windows` | Build per-user Windows x64 and ARM64 installers and checksums |
| `npm run test:windows` | Exercise the desktop launcher and prebuilt Windows release servers |
| `cargo fmt --all --check` and `cargo clippy --workspace --all-targets -- -D warnings` | Check Rust formatting and lints |

For a compiled checkout, `cargo run --locked` serves the production client after `npm run build:client`. The health endpoint is [`GET /api/v1/health`](http://127.0.0.1:4370/api/v1/health).

The [implementation plan](PLAN.md) records the original scope. [Browser checks](docs/verification.md) cover the interactive scenarios. See the [artwork notes](docs/artwork.md) for the original figures and font licenses. The first release supports a disconnected editor after loading. Full offline startup, real-time collaboration and other game systems remain outside this milestone.

## License

The original project files are available under the [MIT License](LICENSE). Third-party dependencies retain their own licenses. The bundled [EB Garamond](client/public/EB-Garamond-LICENSE.txt), [Source Serif 4](client/public/Source-Serif-4-LICENSE.txt) and [Source Sans 3](client/public/Source-Sans-3-LICENSE.txt) fonts use the SIL Open Font License 1.1.
