# Marknotes

A local-first Markdown thinking space with notes, graph, and canvas views.

> Status: early development. The app includes plain notes, a link graph, JSON Canvas boards, MQL queries, encrypted folder backups, an optional local assistant, and signed GitHub Releases updates. Android development launching is available; Android release packaging is still in progress.

## Why Marknotes

- Plain `.md` files in a folder you own.
- Collapsible sidebar folder tree with clear nesting guides, including empty and nested folders.
- Notes, wikilink graph with folder hierarchy and sibling lines, and note-backed canvas cards.
- Color-code notes from a palette and see those colors on the graph.
- Built-in MQL queries saved as ordinary Markdown notes.
- Light and dark themes that follow the system until you pick one.
- Designed for desktop and phone from the start.
- No accounts, telemetry, or required cloud service.
- Optional encrypted backups to a cloud-synced folder.
- Optional local assistant that talks only to loopback (`localhost`) Ollama or llama.cpp runtimes.
- Signed in-app updates pulled from GitHub Releases, with automatic checks on startup.

## Development

Prerequisites:

- Node.js 20+
- Rust 1.92+
- Tauri 2 prerequisites for your platform (<https://v2.tauri.app/start/prerequisites/>)
- For Android: JDK 17+ with `JAVA_HOME`, Android SDK with `ANDROID_HOME` (or `ANDROID_SDK_ROOT`), an NDK with `NDK_HOME`, `adb`, and the Rust Android targets below

### Launch

The recommended way to start Marknotes is the cross-platform launcher:

```bash
npm start
```

On Windows you can also run `start.cmd`; on macOS and Linux, `./start.sh`. The launcher checks Node, npm, Cargo, and rustc, installs JavaScript dependencies when `node_modules` is missing or stale, checks port 1420, and then starts `tauri dev`.

```bash
npm start -- --restart       # stop a stale Vite/Tauri listener on port 1420, then launch
npm start -- --build         # production build
npm start -- --doctor        # read-only desktop environment check
npm run launch:doctor -- --android   # make Android checks required
```

If port 1420 is occupied, the launcher shows the listening process and stops without `--restart`. With `--restart`, it only terminates that listener when it looks like a Node-based Vite/Tauri dev server; unrelated processes are left running and reported.

The underlying commands (`npm run tauri:dev`, `npm run tauri:build`) still work if you prefer to run Tauri directly.

### Android

```bash
npm start -- --android
npm start -- --android --open
npm start -- --android --host 192.168.1.20 --device emulator-5554
```

Android mode checks the JDK, SDK, NDK, `adb`, Rust Android targets, and a connected device or emulator. `--open` opens Android Studio instead of running on a device and waives the device check. On the first launch the launcher initializes `src-tauri/gen/android` with `tauri android init --ci` if it does not exist. All other arguments after `--android` (such as `--open`, `--host`, `--device`, `--release`, and `--no-watch`) are forwarded to `tauri android dev`.

Install the required Rust targets once:

```bash
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
```

### Checks and sync

Check both UI and Rust:

```bash
npm run check
```

Pull the latest source and install locked dependencies when resuming work:

```bash
npm run sync
```

To also refresh dependency versions within their semver ranges and run the checks:

```bash
npm run sync:update
```

Dependency updates are also proposed weekly by Dependabot and verified by CI. See [docs/UPDATES.md](./docs/UPDATES.md) for the release, signing, and sync details.

On first launch Marknotes asks where your notes live: use **Find notes on this device** to scan common folders for existing Markdown vaults (or paste a folder path or Windows `search-ms:` link), choose **Open folder…**, or create the default vault. Once chosen, your vault is remembered in app data and reopened automatically on every launch. The sidebar shows every folder in the vault as a collapsible tree, including empty and nested folders; note counts include notes in subfolders, and folders start expanded. Use the refresh button next to search to pick up folders added outside Marknotes, or **Find notes…** from the recent-vaults menu to locate another vault. Hidden dot-folders (such as `.obsidian` and `.git`) and `Marknotes Backups` are skipped. Typing in search shows flat matching notes instead of the tree, and clearing search restores the tree with the active note's folders expanded.

The **Graph** view draws three kinds of connections: dashed lines from parent folders to child folders and notes, dotted lines between notes in the same folder, and solid lines for wikilinks and Markdown links. Switch between **Force** and **Hierarchy** layouts, toggle Folders/Siblings/Links, or click a folder node to focus its subtree. Click the color button in the note header to color-code a note with one of eight palette swatches (or **None**); the choice is saved as `color: "#rrggbb"` in frontmatter, shows beside the note in the sidebar, and sets its node color in the graph.

Toggle **Preview** in the note toolbar to read a note with rendered Markdown. Wikilinks (`[[Note]]`, `[[Note#Heading|Alias]]`), Markdown links to notes, and note embeds (`![[Note]]`) are clickable and open the target note; callouts (`> [!note] Title`) render as styled blocks, and external links open in your default browser.

Click the sun or moon button in the top bar to switch between light and dark mode. The choice is saved on this device; until you choose, Marknotes follows the system theme. The theme applies across notes, the editor, preview, graph, canvas, queries, backup, and assistant views.

### Reinstall or move to another device

Your notes are plain `.md` files in the vault folder shown at the bottom of the sidebar (click the path to copy it). Uninstalling or reinstalling Marknotes does not delete that folder, and Marknotes remembers the last vault you opened plus a short list of recent vaults.

To move your notes to another device (including Android), either copy that folder to a location the other device can read, or click **Export vault copy** in the **Backup** tab and choose an empty folder. The copy includes notes, `.canvas` boards, and empty folders, and can be opened directly with **Open folder**.

Encrypted backups are opt-in. Choose an external backup folder in the **Backup** tab to enable them: a daily snapshot is created on startup, and continuous mode also writes small encrypted batches after changes. Archives include empty folders. You can encrypt new backups with either a generated recovery identity (copy the secret key and use **Import recovery key** on the new device) or a passphrase (entered when needed and kept in memory only while Marknotes runs — never written to disk). To recover on a new device, choose **Restore latest…**, pick the folder with your encrypted backups and an empty destination folder, and optionally open the restored vault right away.

Open the **Assistant** tab to use an optional local model. Marknotes does not bundle or download models: install Ollama or a llama.cpp server separately and select one of its models. The assistant stays unavailable on devices with less than 8 GB RAM or fewer than 4 CPU cores, accepts only loopback endpoints (`http://localhost`, `http://127.0.0.1`, or `http://[::1]`), and never sends note text to a remote host. Settings are stored in `Marknotes/local-ai.json` under the OS app-data directory.

Installed copies of Marknotes check GitHub Releases for a newer signed version shortly after launch. The top-bar update button shows the current state: click the icon to check for updates, or click **Update to vX** when a newer release is available. Progress and the current version are shown in the status bar; the update installs and restarts Marknotes. Releases can be inspected at <https://github.com/ParkerCannon/Marknotes/releases>.

## License

MIT. See [LICENSE](./LICENSE).
