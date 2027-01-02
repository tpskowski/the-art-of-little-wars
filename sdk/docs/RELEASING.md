# Releasing a game module

1. Review gameplay, sources and licenses. Keep secrets, tools, reference snapshots and unlicensed assets out of the public staging directory. Use the [SDK packer](../README.md#building-a-release) on trusted inputs only.
2. Pick a semantic version. Add player-facing release notes to `manifest.history` and retain earlier entries, including skipped versions. Synchronize manifest.json, package.json and package-lock.json. Increment the package version for any distributable change, including style, example or asset changes. Change documentSchema only when the saved format changes.
3. Leave `alw.json` and its first supported version in place. Review [historical lists](TESTING.md#historical-lists) from every earlier supported release. Add the previous version to a matching fixture group or give it separate cases when expectations differ. Run `npm ci` and `npm run release` with the debug host available. Require all [local and isolated host checks](TESTING.md) to pass before retention. Investigate differing bytes on a repeat build. Never replace a previously distributed archive or sidecar.
4. Keep the exact files below in Git. Mark *.lwmod binary. Use a lowercase SHA-256 digest, two spaces, the archive basename and a newline in the sidecar. The SDK inventory inside the ZIP serves a different purpose.

```text
releases/<version>/<id>.lwmod
releases/<version>/<id>.lwmod.sha256
```

5. Add relative links to both files near the top of README.md. Describe the supported host API, installation, limitations and sources. Update CHANGELOG.md and VERIFICATION.md with actual results, package size and digest. Remove preliminary stage language when appropriate.
6. Run the host's `npm run module:check -- ../alw-<id>` with the actual folder name. Review the diff, verify Git includes the archive and checksum, and check a clean checkout before distribution. The tooling leaves commits and publication to the maintainer.
7. As a player, verify the digest with `Get-FileHash <file> -Algorithm SHA256` in PowerShell or `sha256sum -c <sidecar>` in its directory on Linux. Install only trusted packages. In **Administration → Game systems → Install package**, select the intact .lwmod or enter its direct HTTPS URL. Confirm the digest before installing. New releases are enabled immediately.

For update checks, you can also publish a stable download link that always serves the latest .lwmod. The host saves the original link and compares the version inside the archive when an administrator chooses **Update**. Version-specific links continue to serve their original release.

Keep all supported releases available for lists and backups pinned by digest. Keep an independent backup of the host data directory. A module archive alone cannot recover player data.
