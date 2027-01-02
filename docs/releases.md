# Publishing a host release

Every pull request into `main` runs the [validation workflow](../.github/workflows/ci.yml) with read-only permissions. The required **ALW pre-merge** check waits for release planning, Linux regression tests, Linux and Windows packaging, the Windows x64 smoke test and native container tests on both Linux architectures. A failed, cancelled or skipped prerequisite fails the check. Pull requests do not upload release artifacts, write to GHCR or publish releases.

The [Release workflow](../.github/workflows/release.yml) runs once per push to `main`, including documentation changes. It calls the same validation workflow for the merged commit. Merge the changes you want to ship together. No manual tag, personal token or release commit is needed. The [release queue](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#concurrency) serializes the entire workflow. Only the registry job requests `packages: write`. Only the final publishing job requests `contents: write`.

## Downloads

The stamped Cargo version and source SHA are compiled into the Windows, portable and Docker hosts. Compare `little-wars --version` or the `version` and `build` fields of `GET /api/v1/health` with `version` and `source.commit` in `container.json`. Local builds without an explicit `ALW_BUILD_REVISION` report `unknown`. [Create and verify a recovery point](backups.md) with the old binary before upgrading.

On the [latest release](https://github.com/tpskowski/the-art-of-little-wars/releases/latest), choose one of these downloads.

| File | Use |
| --- | --- |
| `The-Art-of-Little-Wars-Setup-<version>-<arch>.exe` | [Windows tray app](windows.md) for x64 or arm64. The installers are unsigned. |
| `little-wars-host-<version>-<platform>-x64.zip` | Portable server and web client for Windows (`win32`) or Linux (`linux`). |
| `little-wars-demo-<version>-<platform>-x64.zip` | Same portable build with the Little Wars demo and its own default data directory. |
| `little-wars-<game-version>.lwmod` | [Install Little Wars](../README.md#adding-a-game-system) in an existing host. Its version comes from the game manifest. |
| `container.json` | Verified GHCR image index and platform digests for the regular host. |
| `SHA256SUMS-<version>.txt` | SHA-256 hashes for all eight downloads. The workflow also checks both installer sidecars before publication. |

## Game system repositories

Merge the host changes first. The five ALW game repositories call the [shared release workflow](../.github/workflows/system-release.yml) from this repository’s `main` branch. They also build that branch to test their packages. The caller grants release permissions in its own repository. No private system code is pushed to the host repository.

On each push to `main`, the system runs `npm run release` and checks the result against the [retained archive and checksum](../sdk/docs/RELEASING.md). A new manifest version produces a stable tag and two downloads, for example `warmaster-0.1.3.lwmod` and `warmaster-0.1.3.lwmod.sha256`. An already published version is skipped. Commit the verified pair with each version bump. Keep all supported pairs unchanged for saved armies. The [release guard](../tools/release-guards.mjs) pins the first committed `alw.json` support version and its epoch. Only deletions of earlier development packages recorded in that initial history are exempt from tag comparisons.

The workflow compares committed archives and sidecars against every stable tag. It rejects changed or missing pairs and requires a new release to outrank every published version. The SDK compares `epoch` first, then semantic version. An intentional numbering reset needs a higher epoch and an unused version string.

For private repositories, download the file while signed in to GitHub and install it from disk. A versioned URL stays pinned to that version. Choose the newer file when updating.

## Version numbers

The workflow queues builds so successive pushes can see the preceding release tag. It uses the stable version in `package.json` for the first release. After that it uses the greater of the checked-in version and the next patch after the highest stable tag. Both `v1.2.3` and `1.2.3` count. For example, with a base of `0.1.22`, successive releases are `v0.1.22`, `v0.1.23` and `v0.1.24`.

For a deliberate jump, update `package.json`, `package-lock.json`, `server/Cargo.toml` and the `little-wars` entry in `Cargo.lock` together. The build stamps those files only in its temporary checkouts. The tag identifies the exact source commit. To reproduce its version locally, run `node tools/release.mjs 0.1.23` with the tag's numeric version in a **disposable checkout** before building. Host releases leave game, SDK and module standard versions alone.

## Image publication

The planner runs once. Every builder checks out the triggering commit and runs the same temporary version stamp. After the existing Linux and Windows builds, native [GitHub-hosted runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) on `ubuntu-24.04` and `ubuntu-24.04-arm` build the two Linux images. Buildx uses the local directory as its context. The Dockerfile checks both npm and Cargo manifests and lockfiles against the planned version. Native builds avoid emulating QuickJS and SQLite.

Each runner loads its exported OCI archive into Docker, checks its layers and source, revision and version labels, then runs the [container lifecycle tests](docker.md#building-and-testing). Only passing archives are uploaded to the workflow. The registry job assembles one OCI index, uploads it with digest preservation and verifies the numeric tag, index by digest, platform manifests and image configurations against the tested bytes. It attests the index using GitHub Actions and stores provenance in GitHub and GHCR.

The release job independently reads GHCR, verifies the image attestation against the workflow and commit, prepares all downloads and attests them, including the checksum file. It checks every uploaded draft asset against its local digest and rechecks GHCR immediately before publishing the draft as the latest stable GitHub Release. The GitHub release keeps generated notes and the usual `v` tag. GHCR uses only the numeric version. No floating image tag is maintained.

## Container metadata contract

Treat the **published, non-prerelease GitHub Release** as the readiness signal. A registry tag can exist sooner. Version 1 of `container.json` uses the following fields.

| JSON path | Required value |
| --- | --- |
| `schemaVersion` | Integer `1`. Reject unknown schema versions. |
| `application` | `the-art-of-little-wars` |
| `version`, `releaseTag` | Numeric host version and corresponding GitHub tag, for example `0.1.23` and `v0.1.23` |
| `source.repository`, `source.commit` | `tpskowski/the-art-of-little-wars` and the full 40-character Git commit SHA |
| `image.repository` | `ghcr.io/tpskowski/the-art-of-little-wars` |
| `image.digest` | Immutable multi-platform OCI index digest |
| `image.platforms` | Object mapping `linux/amd64` and `linux/arm64` to their image manifest digests |
| `hostApi` | Integer `1`, required by the health check in both image tests |
| `storage` | `dataDirectory` is `/data`, `database` is `SQLite`, `migrations` is `on-startup`, `singleWriter` is `true` |

All image digests have the form `sha256:` followed by 64 lowercase hexadecimal characters. The file describes the tested host and storage behavior. It makes no promise of downgrade safety, a minimum upgrade version or compatibility with a particular game's releases. Review the notes and [upgrade procedure](docker.md#upgrades-and-recovery) before changing an existing library.

## Verify a release

Use a current authenticated GitHub CLI, Bash, jq, Docker Buildx and GNU sha256sum in an empty directory. Set `tag` to an actual stable release. The example resolves the commit independently of the downloaded metadata. For private packages, sign in to GHCR first.

```bash
set -euo pipefail
repo=tpskowski/the-art-of-little-wars
tag=v0.1.23
version=${tag#v}
gh release view "$tag" -R "$repo" --json isDraft,isPrerelease,tagName |
  jq -e --arg tag "$tag" '.tagName == $tag and (.isDraft or .isPrerelease | not)'
commit=$(gh api "repos/$repo/commits/$tag" --jq .sha)
gh release download "$tag" -R "$repo" -p container.json -p "SHA256SUMS-$version.txt"
policy=(--repo "$repo" --source-digest "$commit" --source-ref refs/heads/main
        --signer-workflow "$repo/.github/workflows/release.yml" --deny-self-hosted-runners)
gh attestation verify "SHA256SUMS-$version.txt" "${policy[@]}"
gh attestation verify container.json "${policy[@]}"
grep -E '^[0-9a-f]{64}  container\.json$' "SHA256SUMS-$version.txt" | sha256sum --check -
jq -e --arg repo "$repo" --arg commit "$commit" --arg tag "$tag" '
  .schemaVersion == 1 and .application == "the-art-of-little-wars" and
  .releaseTag == $tag and ("v" + .version) == $tag and
  .source.repository == $repo and .source.commit == $commit and
  .hostApi == 1 and .image.repository == ("ghcr.io/" + $repo) and
  (.image.platforms | keys) == ["linux/amd64", "linux/arm64"] and
  ([.image.digest, .image.platforms[]] | all(test("^sha256:[0-9a-f]{64}$")))' container.json
ref=$(jq -r '.image.repository + "@" + .image.digest' container.json)
gh attestation verify "oci://$ref" "${policy[@]}"
docker buildx imagetools inspect --raw "$ref" |
  jq -e --slurpfile meta container.json '
    (.manifests | length) == 2 and
    ([.manifests[] | {key: (.platform.os + "/" + .platform.architecture), value: .digest}]
      | from_entries) == $meta[0].image.platforms'
docker pull "$ref"
```

Use the same [attestation verification](https://cli.github.com/manual/gh_attestation_verify) policy for other downloads. If you downloaded all eight files, run `sha256sum --check "SHA256SUMS-$version.txt"`. For a failed check, stop and retain the previous digest.

## Repository and package settings

- Protect `main` with a pull request rule and require the `ALW pre-merge` check from GitHub Actions on an up-to-date branch. Keep the job name stable and unique. Review release workflow changes. Allow the referenced GitHub-owned actions, both native runners and the job permissions shown in the workflow. The publishing jobs use the built-in token and request `id-token: write` and `attestations: write` for provenance. [GitHub artifact attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations) require an eligible plan. Private or internal repositories require Enterprise Cloud. Missing attestation support blocks publication.
- Allow package creation for the owner. If the package already exists, [link it to this repository and grant Actions write access](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry). Keep this workflow the sole writer to release tags. The registry lookup and upload cannot exclude a simultaneous external writer.
- [Check package visibility](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility) after the first upload. GHCR defaults to private. Public visibility enables anonymous pulls and cannot be reversed. For private use, grant the consuming repository Actions read access or arrange separate read-only access for the consumer. No infrastructure credentials belong in ALW.

## Checks and recovery

The host checks the standalone Little Wars archive against GitHub's SHA-256 digest for every published download with that game version. Both demo ZIPs must contain the identical archive. If the package changed, update `version` and `history` in `modules/little-wars/manifest.json`. Investigate unexpected differences or missing digests before publishing.

Linux runs `npm run check`. Both platforms run `npm run dist`, which starts the portable builds in temporary libraries. Windows also builds both installers, verifies the server architectures and runs the x64 [tray smoke test](windows.md#build-and-verify). The final job verifies installer checksums and requires every download before creating the release.

Inspect [Actions runs](https://github.com/tpskowski/the-art-of-little-wars/actions/workflows/release.yml) for failures. GHCR uploads and GitHub publication are separate operations.

- **Build or test failed** — fix the cause or retry the failed jobs. No registry upload starts until all required platforms pass.
- **Image exists, release incomplete** — use **Re-run failed jobs** on the original run while its artifacts are retained. The same index digest is accepted without replacing the tag. A full rerun reuses completed Linux and Windows packages, including installer checksums and the Linux demo, and retests the saved OCI archives. Only artifacts from this run with the exact planned version and platform qualify. Expired or ambiguous matches stop the retry. Rebuilding missing artifacts can produce different bytes, so retain the originals until publication succeeds. If a different commit is waiting for the same version, finish the original release first, then rerun all jobs for the waiting commit to refresh its plan.
- **Draft created or upload interrupted** — check the draft against the original run's version and commit. If it matches and contains only completed, expected uploads, use **Re-run failed jobs** on that run. An empty matching draft is safe to resume. The publisher uses the release ID returned at creation or found on retry and uploads only missing files. It allows up to 15 seconds of backoff for new files to appear in the inventory. Unexpected files, changed bytes, incomplete uploads or a different target stop publication. Preserve the original artifacts while investigating.
- **Different digest, expired artifacts or stale plan** — never replace a numeric tag or promote unverified bytes. Recover the original tested archives if available. If the version cannot be recovered, leave it unused and advance the checked-in base past it using the version procedure above. A full rerun skips commits already covered by a stable tag. Ship fixes to published releases in a higher version.
