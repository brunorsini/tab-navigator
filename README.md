<p align="center"><img src="extension/icons/256.png" width="112" height="112" alt="Tab Navigator's schnauzer sailor mascot"></p>

# Tab Navigator

Find open tabs by title or address, jump back to a recent tab, or bookmark and close a group of pages. Search and organization run locally in Chrome.

[![Checks](https://github.com/brunorsini/tab-navigator/actions/workflows/checks.yml/badge.svg)](https://github.com/brunorsini/tab-navigator/actions/workflows/checks.yml)
[Releases](https://github.com/brunorsini/tab-navigator/releases) · [User guide](docs/usage.md) · [Privacy](PRIVACY.md) · [Report a bug](https://github.com/brunorsini/tab-navigator/issues)

[![Watch the four Tab Navigator lessons](extension/media/tour-poster.jpg)](https://brunorsini.github.io/tab-navigator/extension/tour.html)

The narrated tour opens on first install and is available in Settings. [Watch the tour online](https://brunorsini.github.io/tab-navigator/extension/tour.html).

## What it does

- **Search tabs.** Type a title, address, or Chrome tab group. Turn on History to find pages you visited, or Bookmarks to find saved pages by title, address, or folder.
- **Switch back.** Jump straight to the last tab or cycle through recent tabs. The order stays fixed while you choose.
- **Work through a group.** Explore the tab map by topic, site, or time since last use. Open a slice to work on just those tabs. For example, you can bookmark old Google Search tabs while keeping Photos and Gmail open.
- **Close duplicates.** See which tabs share an exact address. Close duplicated tabs in one click or choose which copy stays. The Restore banner collapses after 30 seconds. You can still reopen the batch from **Recently closed** for one minute after closing it.
- **Work with individual results.** Close, group, or bookmark checked tabs. Compatible versions of Chrome can also open two selected tabs in split view.

## Install

Install Tab Navigator from the [Chrome Web Store](https://chromewebstore.google.com/detail/tab-navigator/mnpjjfgmfjepgacgplefcjpanofdnmef). Chrome installs approved updates automatically. Click the version number in the popup or read [what’s new online](https://brunorsini.github.io/tab-navigator/extension/whats-new.html).

To load a GitHub release manually in Chrome 127 or later, follow these steps.

1. Download the extension ZIP (`tab-navigator-<version>.zip`) from [Releases](https://github.com/brunorsini/tab-navigator/releases/latest) and extract it into a permanent folder.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Choose **Load unpacked** and select the extracted folder containing `manifest.json`.
4. Pin **Tab Navigator** from Chrome's extensions menu.

Split view requires Chrome 155 or later. The GitHub release runs directly from the extracted folder. For development, load the repository's `extension/` folder.

## Default keyboard shortcuts

| Action          | macOS              | Windows / Linux  |
| --------------- | ------------------ | ---------------- |
| Open search     | Control + E        | Ctrl + Shift + E |
| Toggle last tab | Option + Q         | Alt + Q          |
| Cycle forward   | Option + R         | Alt + R          |
| Cycle backward  | Option + Shift + R | Alt + Shift + R  |

**Q** for a quick return, **R** for recent tabs; **Shift** reverses. These are new-install defaults. Settings shows your actual assignments, including custom bindings. You can also pin and click the toolbar spyglass to search.

In search, **↑/↓** moves the highlight, **Enter** switches tabs, **Command/Ctrl + Enter** toggles selection, and **Escape** closes the popup. Recent-tab cycling previews your destination; Enter confirms it.

Change shortcuts at `chrome://extensions/shortcuts`. Other apps or extensions can claim the defaults. See the [user guide](docs/usage.md) for optional Keyboard Maestro mappings and detailed behavior.

## Privacy

**Your browsing data stays in Chrome.** The developer never receives your searches, browsing history, page text, or tab previews. The extension has no accounts, analytics, ads, or remote code.

You choose when to include history or bookmarks in a search. Page-text search and screenshot previews are separate opt-in settings that require website access. You can exclude sites from previews. Searching or saving bookmarks requests bookmark access, and Chrome may sync them according to your settings. Tab Navigator is disabled in incognito.

Undo reopens a saved address with its tab position and group when available. It cannot recover unsaved edits. Read about local storage, retention, and controls in the [privacy notice](PRIVACY.md).

## Support

Email [support@orsini.org](mailto:support@orsini.org) for help or privacy questions. For public bug reports and feature requests, use [GitHub Issues](https://github.com/brunorsini/tab-navigator/issues). Please leave out private browsing data and screenshots that contain personal information.

## Development

Use Node.js 22 or later, npm, and the `zip` / `unzip` command-line tools:

```sh
npm ci --ignore-scripts
npm run check
npm run package
```

`check` verifies formatting, JavaScript syntax, release contents, permission boundaries, and the unit tests. `package` builds only the explicitly allowed extension files and writes a SHA-256 checksum alongside the ZIP. CI uses read-only permissions and pinned actions.

The [contribution guide](CONTRIBUTING.md) covers optional browser tests and manual checks. [Architecture notes](docs/architecture.md) describe the code and data flow. See [SECURITY.md](SECURITY.md) for private vulnerability reports.

## License

[MIT](LICENSE). The bundled domain parser retains its own MIT notice. Third-party favicon fixtures are used only in tests; their trademarks belong to their owners and do not imply affiliation.
