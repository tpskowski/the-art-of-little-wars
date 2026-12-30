# The Art of Little Wars on Windows

## Install and start

Choose an installer matching **Settings → System → About → System type**. Use x64 on Intel or AMD 64-bit Windows and arm64 on Windows on Arm. The installers target Windows 10 version 1809 or newer, including Windows 11, with .NET Framework 4.7.2 or later. Each includes a native Rust server, the compiled web client and a managed Windows Forms tray application. Players do not need Rust, Node.js or a separate database.

1. Obtain the matching setup EXE from a trusted build or [GitHub Releases](https://github.com/tpskowski/the-art-of-little-wars/releases). Compare `Get-FileHash .\<installer>.exe -Algorithm SHA256` with the accompanying .sha256 file. The local build is unsigned.
2. Run setup as your regular user. Optionally add a desktop shortcut or start the tray at sign-in. Sign-in startup leaves the browser closed.
3. Launch **The Art of Little Wars** from Start. It opens [the local site](http://127.0.0.1:4370/) once the server is ready. Launching again asks the running tray to open the site.
4. On a new library, create an administrator. In **Administration → Game systems → Install package**, choose a trusted .lwmod file or a direct HTTPS link. The game is enabled on installation. Use **Update** to [check for new versions](../README.md#updating-a-game). Each game package supplies its own [library artwork](artwork.md#library-covers). With host 0.1.2 or newer, older packages display a generic cover until updated. Setup leaves existing packages and lists in place.

The tray binds only to 127.0.0.1 on port 4370. Stop any other host using that port or library before launching. Use the [portable host](../README.md#configuration) for custom addresses or reverse proxies.

## Return, back up and exit

Closing a browser tab leaves the server running. Find the soldier icon in the notification area, including the hidden icons menu. Double-click to reopen the site. Right-click to open the library folder, back up, check for updates or stop the server. Wait for **Saved** in open editors before exiting or starting a backup.

| Location | Contents |
| --- | --- |
| `%LOCALAPPDATA%\Programs\The Art of Little Wars` | Installed application and uninstaller |
| `%LOCALAPPDATA%\the-art-of-little-wars` | Default regular host library, including library.sqlite and modules |
| `%LOCALAPPDATA%\Little Wars Desktop` | Update check preference and timestamp |

The installed host shares the regular host's default library. The demo has a separate default. If you already use a custom directory, make sure the shortcut inherits an absolute `LW_DATA_DIR` pointing to it. A value set only in a previous batch file will not reach a Start menu shortcut. Keep data and backups outside the install directory.

**Create backup** takes an online recovery point, rehearses it and exports a checked copy to a new file outside the library. The local copy stays in the backup catalog. Keep both private. Set `LW_BACKUP_KEY_FILE` before launching the tray for encrypted archives. To replace the live library, choose **Exit and stop server** first. See [Backups and recovery](backups.md) for commands, key storage and import of older Windows ZIPs. Browser drafts and original .lwmod downloads are separate.

## Updates and removal

The running tray checks [GitHub's latest release endpoint](https://docs.github.com/en/rest/releases/releases#get-the-latest-release) on first launch and once every 24 hours while running. The request includes the app version and no library contents or credentials. Turn off **Check daily for updates** for manual checks only. The portable command-line host makes no update requests.

A newer stable version adds a tray menu link and a Windows notification. Click to review the release, download the matching installer, take a backup, and choose **Exit and stop server** before running setup again. No automatic downloads or installs occur. Offline or unpublished releases do not interrupt normal use. **Check for updates** displays any connection or release availability error.

To remove the app, exit the tray and use Windows **Installed apps**. Upgrades and uninstall leave the separate library and preferences in place.

## Build and verify

Use a Windows build machine with Node.js 22.18+, stable Rust, Visual Studio C++ build tools for the requested targets, a Windows SDK, the .NET Framework compiler and [Inno Setup](https://jrsoftware.org/isdl.php) (tested with 6.7.4). If needed, set `$env:ISCC` to the full path of ISCC.exe.

```powershell
npm ci
rustup target add x86_64-pc-windows-msvc aarch64-pc-windows-msvc
npm run dist:windows
npm run test:windows
```

To build and test one target, append `-- --arch x64` or `-- --arch arm64` to each npm command. Both tests require a machine capable of running the target executable. An x64 build agent can cross-compile ARM64 with the ARM64 MSVC tools and run those tests on a Windows on Arm machine. The tests use temporary libraries and ports and briefly exercise a tray icon without opening the browser or contacting GitHub.

The build checks the server PE architecture and uses static CRT linkage by default. It produces `dist/The-Art-of-Little-Wars-Setup-<version>-<arch>.exe` and a corresponding SHA-256 sidecar. `npm run test:windows` checks each staged server, opens the `/little-wars` route and compares the served client assets with their files on disk. `npm run dist` continues to build the separate portable ZIPs.

The [release workflow](releases.md) publishes both unsigned installers and their checksums after a successful build on `main`. The tray sees the update once GitHub publishes the stable release. A draft, prerelease or tag alone does not publish a stable update.

Before merging installer changes, test setup, optional shortcuts, first administrator, opening the tray twice, upgrading with an existing library and uninstalling on a clean Windows profile. Check the ARM64 build on Windows on Arm. If signing a local build, regenerate its checksum after signing.
