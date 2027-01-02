# Marknotes

A local-first Markdown thinking space with notes, graph, and canvas views.

> Status: early development. The app includes plain notes, a link graph, JSON Canvas boards, MQL queries, encrypted folder backups, an optional local assistant, and signed GitHub Releases updates. Android development launching is available; Android release packaging is still in progress.

## Why Marknotes

- Plain `.md` files in a folder you own.
- Collapsible sidebar folder tree with clear nesting guides, including empty and nested folders; drag folders (or their notes) into other folders.
- Multi-tab workspace with a pinned Graph tab, split panes, drag to reorder or move tabs between panes, and per-vault session restore.
- Notes, wikilink graph with folder hierarchy and sibling lines, and note-backed canvas cards.
- Color-code folders and notes from a shared palette (tab colors follow their note) and see those colors on the graph.
- Markdown formatting toolbar with shortcut tooltips and keyboard hotkeys for bold, italic, strikethrough, code, links, headings, quotes, and lists.
- Simple plain folder backups by default, with optional encryption for anyone who wants it.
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

On first launch Marknotes asks where your notes live: use **Find notes on this device** to scan common folders for existing Markdown vaults (or paste a folder path or Windows `search-ms:` link), choose **Open folder…**, or create the default vault. You can also select several folders there and **Consolidate** them as named subfolders under one main `Documents\Marknotes` vault without modifying the originals. Once chosen, your vault is remembered in app data and reopened automatically on every launch. The sidebar shows every folder in the vault as a collapsible tree, including empty and nested folders; note counts include notes in subfolders, and folders start expanded. Drag folders or individual notes onto another folder or **Vault root**, or use a folder's **⋯** menu to move/color it. Use the refresh button next to search to pick up folders added outside Marknotes, or **Find / consolidate notes…** from the recent-vaults menu. Hidden dot-folders (such as `.obsidian` and `.git`) and `Marknotes Backups` are skipped. Typing in search shows flat matching notes instead of the tree, and clearing search restores the tree with the active note's folders expanded. Ctrl/Cmd+click or Shift+click to multi-select notes and folders in the tree, then right-click (or use a folder's **⋯** button) for **Open**, **Open in new Marknotes window**, **Open in external app**, **Color**, **Move to…**, and **Delete**. The recent-vaults **⋯** menu also lets you forget individual or all remembered vault paths without deleting any files.

Notes open in tabs beside a pinned **Graph** tab. Clicking a note reuses the current note tab, or switches to the note if it is already open. To open another tab, use **+** in the tab strip or right-click a note and choose **Open in new tab**; right-click a tab for **Close other tabs**. Use **Split view** in the tab strip to create a second pane, drag the divider to resize, and drag tabs to reorder them or move them between panes; the open tabs, active tab, and split layout are restored per vault on startup. Format with the toolbar above the editor or its hotkeys (`Ctrl+B` bold, `Ctrl+I` italic, `Ctrl+Shift+X` strikethrough, `Ctrl+E` inline code, `Ctrl+Shift+C` code block, `Ctrl+K` link, `Ctrl+Alt+1..6` headings, `Ctrl+Shift+Q` quote, `Ctrl+Shift+8` bullet list, `Ctrl+Shift+7` numbered list, `Ctrl+Shift+T` task list); hover any toolbar button to see its shortcut. The **Graph** view draws three kinds of connections: dashed lines from parent folders to child folders and notes, dotted lines between notes in the same folder, and solid lines for wikilinks and Markdown links. Switch between **Force** and **Hierarchy** layouts, toggle Folders/Siblings/Links, or click a folder node to focus its subtree. Hovering a node bolds it and its child relationships while dimming unrelated items; direct linked/sibling neighbors stay partially highlighted. Ctrl/Cmd+click nodes or Ctrl/Shift+drag a selection box to multi-select, then right-click any selected node for the shared context menu (color, move, delete, open in a new Marknotes window, or open in an external app). Right-click empty canvas for **Reset view** and **Refresh graph**. Color-code notes from the note header (`color: "#rrggbb"` in frontmatter) and folders from their **⋯** or graph context menu (saved in `marknotes.json` in the vault root).

Toggle **Preview** in the note toolbar to read a note with rendered Markdown. Wikilinks (`[[Note]]`, `[[Note#Heading|Alias]]`), Markdown links to notes, and note embeds (`![[Note]]`) are clickable and open the target note; callouts (`> [!note] Title`) render as styled blocks, and external links open in your default browser.

Click the sun or moon button in the top bar to switch between light and dark mode. The choice is saved on this device; until you choose, Marknotes follows the system theme. The theme applies across notes, the editor, preview, graph, canvas, queries, backup, and assistant views.

### Managing your data

**Where your notes live.** Your vault is a plain folder of `.md` notes, `.canvas` boards, and `marknotes.json` (folder colors). Its path is shown at the bottom of the sidebar — click it to copy. The default is `Documents\Marknotes` on Windows, or any folder you opened or consolidated into. Marknotes remembers your last vault and recent vaults in `%APPDATA%\Marknotes\vaults.json`, and your open tabs and split panes in `workspaces.json`. Use **Forget all vault paths…** (or the **×** beside a recent vault) in the sidebar's recent-vaults menu to clear those remembered paths without touching your files; with none remembered, the first-run vault picker returns on the next launch. Uninstalling or reinstalling Marknotes does not delete your vault folder.

**Plain backup (default, no password).** In the **Backup** tab, choose an external backup folder and enable backups. Marknotes keeps a readable mirror of your vault in `<backup folder>\Marknotes Vault`, preserving the full folder structure including empty folders and `marknotes.json`, once a day or continuously after edits. There is no key or passphrase to manage. When a backup replaces or removes a file, the earlier version is kept in `<backup folder>\Marknotes History\<date>`, for the 30 most recent days with changes. **Restore from folder…** restores that mirror (or an encrypted backup folder) into an empty folder and can open it as your vault.

**Optional encryption.** Most people do not need it for personal notes on a personal device, but if you want encrypted `.tar.zst.age` archives, expand **Advanced encryption** in the Backup tab and switch **Backup type** to **Encrypted archive**. Choose either a generated recovery identity (copy the secret key and use **Import recovery key** on another device) or a passphrase (entered when needed and kept in memory only while Marknotes runs — never written to disk). **Restore archive…** restores a single encrypted archive.

**Moving or reinstalling.** Copy your vault folder to the new device (including Android), or use **Export vault copy** for a portable plain copy; both include all notes, folders, empty folders, and folder colors. On the new machine, pick that folder in **Open folder…** or **Find notes on this device**. For encrypted backups, bring your recovery key or passphrase and use **Restore from folder…**.

Open the **Assistant** tab to use an optional local model. Marknotes does not bundle or download models: install Ollama or a llama.cpp server separately and select one of its models. The assistant stays unavailable on devices with less than 8 GB RAM or fewer than 4 CPU cores, accepts only loopback endpoints (`http://localhost`, `http://127.0.0.1`, or `http://[::1]`), and never sends note text to a remote host. Settings are stored in `Marknotes/local-ai.json` under the OS app-data directory.

Installed copies of Marknotes check GitHub Releases for a newer signed version shortly after launch. The top-bar update button shows the current state: click the icon to check for updates, or click **Update to vX** when a newer release is available. Progress and the current version are shown in the status bar; the update installs and restarts Marknotes. Releases can be inspected at <https://github.com/ParkerCannon/Marknotes/releases>.

## License

MIT. See [LICENSE](./LICENSE).
