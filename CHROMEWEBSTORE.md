# Chrome Web Store listing and submission

Store copy, permission explanations, and reviewer instructions for Tab Navigator.

## Listing

- Name: **Tab Navigator**
- Version: **1.10.7**
- Category suggestion: **Functionality & UI**
- Language: **English**
- Minimum Chrome version: **127**
- Single purpose: Help people find and manage their browser tabs, including returning to a previously visited page.
- Short description (manifest): Search open tabs, history, and bookmarks. Switch to your last tab or bookmark and close a group. All on your device.
- Homepage: https://github.com/brunorsini/tab-navigator
- Support URL: https://github.com/brunorsini/tab-navigator/issues
- Public contact email: **support@orsini.org**
- Privacy URL: https://github.com/brunorsini/tab-navigator/blob/main/PRIVACY.md
- Price: free.
- Remote code: **No**. All executable code is bundled.

## Detailed description

Find an open tab by typing part of its title, address, or Chrome tab group. Press Enter to switch. You can also jump back to the last tab with a shortcut or cycle through recent tabs. Turn on History to find a page you visited, or Bookmarks to search your saved titles, addresses, and folder names.

When it’s time to clean up, open Organize tabs. Its tab map shows what’s open by topic, site, or time since last use. Pick a slice to work through just those tabs. For example, open google.com and choose Google Search to clear search results while keeping Photos and Gmail open. Check individual pages or Shift-click a range. You can bookmark the selection in a folder you choose, close it, or do both.

Repeated addresses are marked. Keep one copy per page and close the extras, or review the copies to choose which ones stay. Each close has a one-minute Undo. Restoring reopens the saved address. Unsaved edits can be lost when a tab closes.

Search runs on your device. Tab Navigator reads open-tab titles and addresses and uses recent tab activity to order results. History is searched only when you turn it on for a query. Two optional settings let you search loaded page text or see screenshot previews of pages you visit. Previews can include anything visible on the page. You can clear them or exclude sites in Settings. Both features ask for website access, and their data stays in Chrome. There are no accounts, ads, or analytics.

## Permission justifications

| Permission                           | Purpose                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tabs`                               | Read open-tab titles, URLs, and tab metadata to populate and rank search results and find the intended tab.                                                                                                                                                                                                                                                                                               |
| `favicon`                            | Display cached website icons beside tab, history, and bookmark results through Chrome's local `_favicon` resource. No external icon service or direct website request is used.                                                                                                                                                                                                                            |
| `tabGroups`                          | Read group titles for matching and create or update groups for selected tabs at the user’s request.                                                                                                                                                                                                                                                                                                       |
| `history`                            | Read Chrome history titles, URLs, and visit times for the independently selectable history source. The extension never adds, edits, or deletes history records.                                                                                                                                                                                                                                           |
| `storage`                            | Save preferences, a durable local Undo journal for bulk closes, saved bookmark selections, session recency, preview state, short-lived close reviews, and optional bounded page excerpts.                                                                                                                                                                                                                 |
| `scripting`                          | Inject packaged scripts for optional page-text search and on-demand pre-close input checks, only after optional website access has been granted. Close checks report frame addresses and whether edits may be present. Field values stay in the page.                                                                                                                                                     |
| Optional `<all_urls>`                | Chrome requires this host permission for automatic visible-tab screenshots. Requested when the user enables previews. Captures are restricted to the focused, visited HTTP or HTTPS tab, subject to the user’s site exclusions.                                                                                                                                                                           |
| Optional `bookmarks`                 | When the user turns on bookmark search, read saved titles, URLs, timestamps, and folder paths for local matching. When the user saves tabs, show writable folders, check existing bookmarks, and save selected pages in the chosen folder.                                                                                                                                                                |
| Optional `http://*/*`, `https://*/*` | Read descriptions, headings, and bounded text excerpts from open pages for optional local text search. Also supports on-demand form/editable-region checks before closing tabs. Disabled by default; page-text search requests access in settings, while close review can request access for only the selected websites. No website access is needed for title/URL/group/history search or tab switching. |

## Privacy practices

- **Web history.** The extension reads open-tab addresses and titles, last-used times, and, when enabled, Chrome history and bookmarks to find pages. Closing a tab saves its address and position locally for Undo.
- **User activity.** Tab activation and window-focus events update the local recent-tab order. The organizer remembers navigation and scroll position when moving between its views.
- **Website content.** With permission, the extension indexes loaded page text and can save reduced screenshots of visited tabs. Visible content can include personal messages or other sensitive information. When checking for unsaved edits, it returns a status instead of copying field values.
- **Remote code.** Select **No**. All JavaScript is bundled. Optional folder suggestions use Chrome’s built-in on-device model. Chrome manages any model download.
- **Limited use.** Data is used to find and manage the user’s tabs. The extension does not sell data, send it to the developer, use it for advertising or unrelated purposes, or use it to determine creditworthiness. Chrome may sync bookmarks that the user chooses to save.

Review these descriptions against the dashboard’s current data categories and certify the statements that describe the submitted build. Local processing still needs disclosure. [Privacy practices fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) · [User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)

## Test instructions for the reviewer

No sign-in or test credentials are needed. In a regular Chrome window, open `https://example.com/` in two tabs and `https://example.org/` in a third. Open Tab Navigator from the toolbar. Search for “example” and switch to one of the results. Reopen Tab Navigator, choose **Organize tabs → Duplicates**, and close one duplicated tab of example.com. Dismiss the Restore banner with **×** or let it collapse after 30 seconds. Within one minute of closing the tab, open **Recently closed** and choose **Restore** to reopen it.

To try the map, choose **Tab map → Site** and click a site name. Choose **Bookmark** to see the optional permission request and folder picker. Save a page to a named folder and close it. Reopen the popup, turn on **Bookmarks**, search for the folder name, and press Enter to reopen the saved page.

## Upload and submit

1. Sign in to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole/). For a new publisher, complete registration, enable two-step verification, and verify the public contact address. Review the publisher name and make the appropriate trader declaration. Google displays traders’ verified contact details on the listing. [Account setup](https://developer.chrome.com/docs/webstore/set-up-account) · [Trader verification](https://developer.chrome.com/docs/webstore/program-policies/trader-verification-faq)
2. For a first submission, use **Add new item** and upload `dist/tab-navigator-1.10.7.zip`. For an existing draft, open that item and upload the package there. Its manifest is at the ZIP root. The accompanying `.sha256` file verifies the download.
3. Under **Store listing**, paste the description and links above. Extract the store materials archive to upload the 128 × 128 icon, the 440 × 280 small promotional tile, and one or more of the 1280 × 800 screenshots. For a local build, the prepared assets are in `dist/store-1.10.7/`. Store listing assets and the extension package upload separately. [Listing fields and assets](https://developer.chrome.com/docs/webstore/cws-dashboard-listing)
4. Under **Privacy**, enter the single purpose, permission explanations, privacy URL and data disclosures above. Under **Distribution**, choose **Free** and **Public**, and confirm the regions you intend to serve. Enter the reviewer instructions under **Test instructions**.
5. Preview the listing, then select **Submit for review**. Google can publish automatically after approval. To make a final check yourself, turn off automatic publication in the confirmation dialog and publish from the dashboard after approval. [Google’s submission guide](https://developer.chrome.com/docs/webstore/publish)
