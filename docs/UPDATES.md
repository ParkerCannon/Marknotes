# Updates and dependency sync

Marknotes has two separate update paths:

1. **Installed app updates** — the desktop app checks GitHub Releases, verifies a signed installer with the configured public key, downloads it, and restarts.
2. **Development updates** — a local script pulls the latest source from GitHub and installs dependencies from the lockfiles.

## Installed app updates

The updater is configured in `src-tauri/tauri.conf.json` and uses the Tauri updater plugin.

- Manifest URL: `https://github.com/ParkerCannon/Marknotes/releases/latest/download/latest.json`
- Public signing key: stored in `tauri.conf.json` under `plugins.updater.pubkey`
- Update check: automatic shortly after launch in release builds, and manual by clicking the version in the status bar
- Install flow: `download → verify signature → install → restart`
- Production bundles set `bundle.createUpdaterArtifacts: true`, which produces the NSIS updater archive, its `.sig` file, and `latest.json` when built by the release workflow.

If no release exists yet, or the device is offline, the automatic check fails silently. Clicking the version in the status bar runs a manual check and shows a short error if the check fails.

### Signing key

A key pair was generated during setup:

- Public key: committed in `src-tauri/tauri.conf.json` as `plugins.updater.pubkey`
- Private key: stored outside the repository at `%USERPROFILE%\.marknotes\updater.key` (on this development machine)
- Public key copy: `%USERPROFILE%\.marknotes\updater.key.pub`

Back up the private key somewhere safe. If it is lost, already-installed versions cannot trust future updates and users would need to reinstall manually. Never commit the private key.

Add the private key to GitHub as a repository secret before publishing a release:

1. Open `https://github.com/ParkerCannon/Marknotes/settings/secrets/actions`
2. Create `TAURI_SIGNING_PRIVATE_KEY` and paste the **full contents** of `%USERPROFILE%\.marknotes\updater.key`
3. The key was generated without a password, so `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` can be left unset (or set to an empty value if GitHub requires the secret to exist)

### Publishing a release

The `.github/workflows/release.yml` workflow runs on tags matching `v*`. It builds the Windows NSIS installer on `windows-latest`, signs the updater artifact, creates the GitHub Release, and uploads `latest.json` so installed apps can find it.

`tauri-action` initially writes GitHub REST API asset URLs (`https://api.github.com/.../releases/assets/<id>`) into `latest.json`. The workflow then runs `scripts/rewrite-updater-manifest.mjs` to replace those with direct download URLs (`https://github.com/ParkerCannon/Marknotes/releases/download/<tag>/<asset>`). Direct URLs avoid GitHub's unauthenticated API rate limit (60 requests per hour per IP) and stream straight from the release CDN. GitHub's download CDN can briefly serve the previous `latest.json` after the rewrite; both versions are valid manifests for the same signed installer.

Release steps:

1. Update the version in all three places:
   - `package.json`
   - `Cargo.toml` under `[workspace.package]`
   - `src-tauri/tauri.conf.json`
2. Refresh lockfile metadata:
   ```bash
   npm install --package-lock-only
   cargo check --workspace
   ```
3. Run the checks:
   ```bash
   npm run sync -- --check
   ```
   (Commit the version changes first, since `sync` refuses to pull with a dirty tree; or run `npm run build && cargo test --workspace` directly.)
4. Commit and tag:
   ```bash
   git add -A
   git commit -m "chore: release v0.2.0"
   git tag v0.2.0
   git push origin main --tags
   ```
5. Watch the **Release** workflow finish. Once published, open an older installed app and click the version in the status bar (or wait for the startup check).

The release is published immediately (not as a draft) so the `releases/latest/download/latest.json` URL resolves as soon as the workflow completes.

## Development sync

Use the sync script whenever you resume work on another machine or after pushing changes from elsewhere:

```bash
npm run sync
```

It refuses to run with uncommitted changes, then runs:

1. `git pull --ff-only`
2. `npm install` (from `package-lock.json`)
3. `cargo fetch` (from `Cargo.lock`)

To also refresh dependencies within their declared semver ranges and run the full checks:

```bash
npm run sync:update
```

That runs `npm update`, `cargo update`, the frontend build, and the Rust workspace tests.

Flags can be combined manually:

```bash
npm run sync -- --update --check
npm run sync -- --allow-dirty
```

`.github/dependabot.yml` also opens weekly grouped pull requests for npm, Cargo, and GitHub Actions updates so major dependency upgrades are proposed and tested through CI.

## CI

`.github/workflows/ci.yml` runs on pushes to `main`, pull requests, and manual dispatches. It installs from `package-lock.json`, builds the frontend, and runs `cargo test --workspace` on `windows-latest`.

## Android note

The Tauri updater plugin currently targets desktop installers. Android updates will need Play Store/obtainium-style distribution or a separate APK update flow once Android packaging is added.
