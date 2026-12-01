# Using Tab Navigator

## Shortcuts

| Action                                      | macOS              | Windows / Linux  |
| ------------------------------------------- | ------------------ | ---------------- |
| Open search                                 | Control + E        | Ctrl + Shift + E |
| Jump to the last tab; press again to return | Option + Q         | Alt + Q          |
| Cycle forward through recent tabs, older    | Option + R         | Alt + R          |
| Reverse the cycle                           | Option + Shift + R | Alt + Shift + R  |

**Q** is a quick return; **R** opens recent tabs; **Shift** reverses. The defaults are reachable with the left hand on a QWERTY keyboard. Windows/Linux search adds Shift because Chrome already uses Ctrl + E for address-bar search. On Mac, Control + E also has a text-editing meaning, and Option-letter shortcuts can affect special-character entry. Change any binding at `chrome://extensions/shortcuts` if it conflicts with your keyboard layout, website, or another extension. Settings and the popup show the actual assigned keys. You can always pin and click the toolbar spyglass to search.

Type to search, use Up/Down to select, and press Enter to switch. Command/Ctrl + 1–9 opens the corresponding result. Escape or the top-right × closes the palette immediately. The × inside the search field clears the query. Tab navigates the filters and settings button. Inside the palette, Option/Alt + Left/Right also cycles through recent tabs.

Cycling opens the same palette in a visual recent-tab mode. It freezes the MRU order and moves only the highlight, keeping the current page active until you press Enter. Escape or clicking outside cancels. The last-tab shortcut remains an immediate two-tab toggle. Chrome 127 or later is required for the browser-wide popup API.

**Optional Keyboard Maestro setup:** in Chrome’s shortcut settings, assign forward cycling to Control + Shift + 7, backward cycling to Control + Shift + 8, and last tab to Control + Shift + 9. Map Command + Option + Tab to the forward key and Command + Option + Shift + Tab to the backward key. Any preferred last-tab gesture can send the last-tab key. Hold the modifiers while tapping Tab to move through the list; Shift reverses. **Enter confirms, Escape cancels.** Releasing the modifiers leaves the list open. No extra confirmation shortcut or release macro is needed.

**Upgrading from the numeric defaults:** command names stay the same. Chrome preserves customized assignments, but an unchanged old default can move to the new default on update. If Keyboard Maestro sends the numeric keys, check the three assignments above after reloading and set them explicitly if needed; the macros themselves do not need to change.

Chrome does not directly accept Tab in extension bindings; Keyboard Maestro can translate alternative gestures into supported keys.

Last-used times are color coded consistently in search, recent-tab switching, and duplicate review: green under one hour, amber from one hour to 24 hours, and soft red from 24 hours onward. The text remains visible; hover for the full date and time. Unknown times stay neutral. This is time since last use, not tab creation. Colors update when rows render, without background polling or changing their order.

Last use takes the newer of Chrome's per-tab `lastAccessed` and the extension's recorded activation, window focus, or active-tab navigation. An old cached timestamp cannot mask a newer Chrome visit. Returning to duplicate review refreshes ages and identifies the most recent copy in each exact-URL group without moving rows or resetting Keep/Close choices. Fragment changes stay attached to their individual tab IDs; using one tab does not mark every copy as recently used.

The toolbar uses the simple golden spyglass at small icon sizes. The popup and full pages retain the detailed sailor mascot.

## Selecting and organizing results

The footer reports the exact matching **open-tab** count. Every match is available by scrolling; only visible rows and a small buffer are mounted. **Select all N tabs** includes matches outside the viewport. Use ↑/↓ to highlight a result and **Command + Enter** (Ctrl + Enter on Windows/Linux) to check or uncheck it without leaving search. Repeat on other results to select a batch. Holding the shortcut toggles only once. Plain Enter switches to the highlighted tab; Space still types into the query. Individual checkboxes or Command/Ctrl-click also toggle a tab. Changing the query clears selection, and changing scope removes selections outside the results. History records are not selected for tab actions.

- **Close N tabs** immediately closes the explicitly selected tabs without a review page or website-permission request. Hovering a search-result tab reveals an × with the same behavior; clicking its title, icon, or other non-checkbox area switches to it. One Undo bar shows the latest close with a **Restore** button and a countdown. If you close more tabs, expand the bar to see earlier actions by title and address. A bulk close restores the batch together. Each action has its own 60-second window. The countdown survives closing/reopening the popup and worker suspension. A local recovery journal is saved before removal; storage failure prevents closure. Failed restores retain only the remaining tabs and get another minute to retry. Reopening restores URLs, positions, pins and groups where possible, not unsaved forms, navigation stacks, or page state. Empty windows keep a new tab so Restore remains reachable. Expired journal entries are discarded on the next close or restore.
- **Add to group** chooses an existing group or makes a named group in each affected window. Existing groups collect selected tabs into that group's window. Pinned tabs must be deselected or unpinned first.
- **Add to bookmark folder** first saves the selected titles and addresses locally, then opens a dedicated page. Optional bookmark permission is requested there, so its dialog cannot dismiss the task. Choices survive page reloads; **Continue** in search reopens the latest unfinished selection. Choose an existing folder or create a named subfolder. Cancel or the × beside an unfinished bookmark action discards that selection without closing any tabs. Completed saves discard their temporary URL backup. Duplicate URLs are skipped; failed entries remain selected for retry. Chrome may sync bookmarks according to its own settings.
- **Open in split view** pairs exactly two selected tabs using Chrome's native split view (Chrome 155+). Both must be in the same window and group, with matching pinned/unpinned state, and neither can already belong to a split. The action explains incompatible selections. Eligible tabs are placed next to each other before pairing; if pairing fails, their earlier position is restored when still possible. It never duplicates tabs, silently changes their groups, or substitutes separate windows. Availability is checked at runtime.

Clicking × leaves the highlight at the gap in the results. The next row takes its place, or the previous row if you closed the last one. Closing a background tab keeps the same browser tab active. If you close the active tab, Chrome chooses its replacement and the list keeps your place. Restore activates and highlights the reopened tab; for a batch it prefers the tab that was current when closed, otherwise the first successfully restored tab. If Chrome dismisses the popup during the switch, the next opening can consume the same highlight target for up to one minute. Once applied, background refreshes do not pull the highlight away from subsequent keyboard navigation.

## Duplicates and close checks

When a search includes repeated addresses, the repeated pages appear by name above the results, alongside their copy counts. Use a page’s close button for its extras, or close extras across the search in one action. For more than two repeated pages, expand the list to see the rest. The matching rows identify which copies the cleanup keeps and which are extras. Each action has a one-minute Undo. The path, query string, and fragment must all match.

**Organize tabs → Duplicates** shows one card per repeated HTTP or HTTPS address. Each copy shows its last use, window and group. By default the newest copy stays open, as do pinned, active and audio-playing tabs. Use a card’s **Close** button to close the marked extras immediately. To clear an address entirely, mark the last copy and choose **Close all N copies** on that card. You can explicitly mark a pinned, active or audio-playing tab here. The bottom **Close** button acts only on marked copies in duplicate groups matching the filter. Each close has its own one-minute Undo.

The large number at the top counts open tabs across your Chrome windows, even when you filter the duplicate groups. After a close, the result tells you how many closed tabs were loaded and how many Chrome had already unloaded. An unloaded tab still counted as open, but Chrome had already released its page contents.

Before closing an extra copy, Tab Navigator checks that its address still matches and that a copy you chose to keep is still open. Marking every copy on the full page allows the last one to close as well. Where website access is already available, cleanup looks for possible edits, including changed form fields and selected files. Detected edits or an inconclusive inspection keep the tab open. A copy can close without inspection if Chrome has already unloaded it or website access was never granted.

Identical addresses can contain different drafts, especially in custom editors. Undo reopens the address and restores the tab’s position, pin and group where possible. Unsaved work can be lost.

## Search behavior

- Every opening starts with **Tabs on, History off**. Check History to search both sources with the same query; uncheck Tabs to search only history. Sources apply only to the current opening.
- On opening, **Current tab** shows the page you’re on by its favicon and title. The first **Switch to** result is ready for Enter. Press ↑ once from that result and Enter, or click the current tab’s title, to stay on the page. Esc also dismisses the popup. After switching, reopen Tab Navigator and press Enter to go back. Search results show the address and mark the current tab whenever it matches.
- Tab and history results load their favicons through Chrome's local favicon cache. Icons are loaded lazily as results become visible. No external favicon service or direct request to the website is used; missing icons use Chrome's generic icon or a local text fallback.
- **Show tab previews** in Settings saves a small image after you visit a web tab. Until then its favicon stays in place. Once an image is available, the site icon appears in its corner. History entries keep their usual favicons. The preview cache is local, limited to 24 MiB of image data and usable only during the browser session. **Manage preview privacy** lets you clear previews or exclude domains and their subdomains.
- Matching uses page titles, decoded URLs, tab-group names, and optionally page context. Exact whole-title/address matches rank first. Whole-word title and hostname matches (including all query words split across those fields) come next, ordered by most recently used. Partial matches, URL-path mentions, group names, and page context follow; one-edit typo matches come last. Recency decides order within each quality tier, before small field/position bonuses. Matching ignores case and accents. Quotes require an exact phrase.
- History is read only when enabled and the query is nonempty. The complete phrase and up to three individual words are queried against Chrome's title/URL history, with up to 400 candidates per query and up to 1,600 deduplicated candidates. All candidates are ranked against the same complete query. Chrome does not retain the body text of historical pages; historical page contents are not searched, and typo matching depends on the candidates Chrome returns.
- If a history result is already open, Enter activates that tab instead of opening a duplicate. Multiple open tabs with the same URL remain independently selectable.
- **Group by domain** appears only when the query contains non-whitespace text. Its preference is on by default and remembered locally, even when clearing the search hides the button. During a search it combines a site and its subdomains (for example, `example.com`, `docs.example.com`, and `app.example.com`). Exact matches stay in their own section at the top. A domain matching the query precedes other website groups, so GitHub mentions come after the matching website’s own pages. Each group preserves the same relevance-then-recency ranking. Empty searches and the recent-tab switcher remain in global MRU order. Country suffixes such as `com.br` and private hosting domains such as `github.io` are handled by the bundled Public Suffix List.
- Result order stays stable automatically throughout each search. Background updates and delayed history do not move existing matches; new matches append and removed/nonmatching tabs disappear. The highlighted tab and checked tabs are retained when possible. Reopening search or changing the query, sources, window scope, or domain toggle starts a fresh ranking. There is no manual order-lock control.
- **This window** applies to open-tab results and switching. History remains browser-wide.
- **Search page text** is opt-in in settings. It requests HTTP/HTTPS website access and scans loaded page text in short idle slices on load, revisit, and title/navigation events. This includes text deep in an article. It does not continuously observe every body mutation, download closed/discarded tabs, parse PDFs or local files, perform OCR, understand video/audio, or retrieve YouTube transcripts. Text in frames and closed shadow roots is not indexed.
- Captures are bounded to 200,000 text characters, 12,000 text nodes, or 200 ms of processing, split into approximately 4 ms slices. Descriptions and headings have separate small caps. The session cache retains at most 350 pages and two million total text/heading/description characters, evicting older captures. These deliberate limits keep the feature practical on older machines; it is not an unlimited full-document search engine.
- Page text skips form fields, editable areas, explicitly hidden elements, and elements marked `data-relay-private`. Other text may contain personal information. Closing a tab removes its excerpt; disabling the feature clears all excerpts. Website access needed for enabled previews is retained.

## Reliability and resource use

Manifest V3 with a service worker that is allowed to sleep. No keepalive interval, bundled AI model, remote font, analytics, remote favicon request, or server. The bundled MIT-licensed tldts parser (about 132 KB) groups domains using its local Public Suffix List; it never downloads code or lists at runtime. Recency and cycling state live in `chrome.storage.session` and survive worker suspension. Browser restarts rebuild recency from Chrome's tab timestamps. Preferences live in `chrome.storage.local`.

Activation and state mutations are serialized to avoid races. Tab closure and replacement are handled, stale content is invalidated on navigation, and delayed history searches cannot overwrite a newer query. Private browsing is disabled by manifest.

Cycling checks whether its popup actually exists before reusing a saved preview. If the popup crashed or disappeared without sending its close signal, the next cycle shortcut opens a fresh session immediately. A visible switcher keeps the same order and selection across repeated forward/backward commands.

The popup validates its markup before loading the interactive code. An older cached document is refreshed once; a persistent mismatch shows Retry and Close instead of failing on a missing button. The popup build, manifest, and required controls are checked by the test suite. After an unpacked update, reload the extension once in `chrome://extensions` to activate the new background worker. Clear previously recorded errors before testing, so new failures can be distinguished from old reports. Updating source files alone does not reload the worker.

Designed for modest machines, including machines with 8 GB of RAM; total Chrome memory depends on the open sites. No end-to-end measurement on an 8 GB machine has been performed. The ranking benchmark in `npm test` reports local timing for 2,500 entries.

## Tab map

Choose **Organize tabs → Tab map** to see your unpinned web tabs. The inner ring shows topics, sites, or time since last use. Hover over a slice to preview titles. Click a slice or its legend entry to inspect the tabs it contains. Changing views stays within that selection. For example, choose **Age → 3–6 months**, then **Site** to see only the sites in that age range. The heading shows where you are. Click a parent group to go up one or more levels, or choose **Back to all tabs** to return directly to the full view.

Choose **Visit** to look at an open tab. From the visited tab, open the toolbar popup and choose **Return to Organize**. It brings your group, selection, and scroll position back into view. You can also use the last-tab shortcut right after visiting.

The counter beside the group name shows how many tabs are in that group out of all open tabs in regular Chrome windows, including pinned tabs. Closing or restoring a tab in the group updates both numbers. Changes elsewhere update the total.

Open **Site → google.com** for the **Services** view. Google Search results, Google Photos, NotebookLM, Gmail, and other services have separate rows. For example, use **Close all** on Google Search to close only the search results in this group. The count on the button shows how many tabs it targets.

The copy badge on a repeated page shows how many tabs share its full address. Inside a group such as Watch, choose **Close N extra copies** to keep a copy of every address in that group. The button shows how many copies can close. Active and audio-playing copies stay open, as does the tab you opened Organize from. When none of those apply, the most recently used copy stays. Matching tabs outside the group appear separately and stay open. Use **Restore** within one minute to undo the whole batch.

Choose **Review duplicates** to pick which copies stay, or click a page’s copy badge to review that address. For all repeated pages in your workspace, choose **Back to all tabs** and open **Duplicates**.

Check a page, then **Shift-click** another checkbox or title to select every visible page between them, including both ends. Uncheck the first page to clear a range the same way. **Select all** and **Clear** apply to the entire current group, including pages in collapsed folders and behind **Show more**.

Use **Bookmark…** or **Close** beside a group, a suggested folder, or a page to act on just those tabs. Expand a repeated page to act on one copy. For a custom selection, check the pages you want and use the selection toolbar. **Bookmark** and **Bookmark and close** both ask where to save. Choose an existing Chrome folder, create a subfolder, or keep the suggested folder structure under Tab Navigator. **Bookmark and close** verifies each saved address before closing its tabs. Tabs that are active, playing audio, newly pinned, or navigating stay open. You can restore a recent close from the map.

Rename suggested folders or move individual pages before bookmarking. **Suggest folders** can refine checked pages using Chrome’s on-device model when available. Already-filed bookmarks under Tab Navigator are reused.
