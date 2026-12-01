# Tab Navigator privacy notice

Tab Navigator searches browser tabs and history locally. It has no server, accounts, analytics, advertising, telemetry, or cloud AI service, and does not transmit search terms, browsing history, page content, or settings to its developer or another service.

The tab map groups open pages locally by topic, site, or time since last use. If you choose **Suggest folders**, Chrome’s on-device model receives selected page titles, hostnames, and suggested or existing folder names. Chrome may first download the model. Titles and folder suggestions stay on the device. Saving requests optional bookmark access. You choose an existing folder, a new subfolder, or the suggested folders under Tab Navigator. Chrome may sync saved bookmarks according to your browser settings.

## Data used

- Tab titles, URLs, group names, identifiers, and access times are used to display, rank, and activate tabs.
- Website favicons are read through Chrome's local favicon cache to identify tab and history results. The extension does not contact external favicon services or fetch icons directly from websites. Chrome itself manages its browser favicon database.
- Chrome history titles, URLs, and visit times are read when history search is enabled. Tab Navigator does not modify or delete your browser history.
- Appearance, domain grouping, window scope, and preferences for page text, previews, and excluded preview domains are stored in Chrome's local extension storage. Search source choices last only while the palette is open and reset to tabs only when reopened.
- Chrome’s extension session storage holds tab activation times, cycling order, and the tab identifiers used to return to Organize after visiting a result.
- After a close or restore, session storage briefly holds the action type, tab identifier, timestamp, and a one-use token. Search uses this to identify when the current tab is outside the results or to highlight a restored tab. The token is valid for one minute and discarded when the popup consumes it. It contains no page content.
- If you enable page-text search and grant website access, descriptions, headings, and bounded text excerpts from open HTTP/HTTPS pages are stored in extension session storage. Form fields, editable areas, explicitly hidden elements, and elements marked `data-relay-private` are skipped. Other page text can contain personal information. The feature does not capture screenshots or audio and does not retrieve content from a server.
- Optional tab previews capture the visible part of a visited HTTP or HTTPS tab. A screenshot can include anything visible, including private messages or form fields. Only a reduced image is cached locally. The full-size capture is temporary. The image cache has a 24 MiB limit and uses a key held in Chrome’s extension session storage. Closing the tab, changing its address, or disabling previews removes its image. A new browser session cannot read images from the previous session.
- Closing stores tab URLs, titles, positions, pins and group metadata in a local recovery journal before removing tabs. Each batch can be restored for 60 seconds after closing, including after popup closure or worker suspension. Successful restores remove completed entries; failed restores keep only the remaining entries with another minute to retry. Expired entries are discarded on the next close or restore, or when the extension is removed. The journal is not uploaded and does not capture form data or navigation stacks.
- Organize stores the current groups’ tab IDs and addresses, view, and scroll position in that tab’s navigation history. This lets Back and Reload reopen the same group.
- Closing duplicates in search or in **Organize tabs → Duplicates** uses existing website access to check standard forms and editable regions on demand. The check returns the frame address and information about checked frames, including their status and reason. Typed values stay in the page. Pages with detected edits stay open. A duplicate can close without inspection if it is already unloaded or website access was never granted. Manual single-tab and selected-tab closes in search skip input checks. For explicit selection reviews, the extension keeps up to six sets of tokens and URL/status metadata in session storage. Tokens expire after ten minutes. Completing a review consumes its token, and starting a new review removes expired records.
- Bookmark selections made in the search popup are saved locally before opening the permission dialog, including selected titles/URLs and folder choices. Pending selections remain until completed, discarded, or the extension is removed. Completed selections discard their saved URLs and retain counts and outcome information. Search offers to resume the latest unfinished selection.
- Optional bookmark access is requested when you choose the bookmark-folder action. The extension reads Chrome’s bookmark tree to show writable folders, checks existing addresses when saving a group, and writes the selected titles and addresses to your chosen folder. Group actions modify Chrome tab groups at your request.
- Split view moves two selected compatible tabs next to each other and pairs them using Chrome's native split-view API. No page contents are read for this action.

## Retention and controls

Search queries and history results are held in memory while the search palette is open. Chrome history is queried only after history is enabled and a nonempty query is entered. Tab text is capped at 200,000 characters per page and two million combined text/heading/description characters across at most 350 pages. Older captures are evicted when the budget is reached. Tab text is removed on tab closure and invalidated when the tab navigates. Session data is cleared at browser session end or extension reload; preferences remain until changed or the extension is removed. The extension does not sync its settings, saved selections, or recovery journal. Bookmarks created at your request may sync through Chrome according to your browser settings.

Tab previews and page-text search are separate opt-in settings. Chrome asks for website access when you enable them. Turn off either feature to stop it and clear its stored content. In **Manage preview privacy** you can clear all preview images or exclude domains, including their subdomains. Website access needed by the other enabled feature is retained. An explicit selection review can also request access for individual sites. You can revoke site permissions in Chrome. Tab Navigator does not run in incognito.

Selecting a history result may open its website, which then follows that site's own data practices. Tab Navigator's search itself makes no remote requests.

Tab Navigator's use of information received from Chrome APIs follows the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data), including its Limited Use requirements. Data is used only for the tab navigation and organization features described here. It is not sold, used for advertising, or used to determine creditworthiness.

## Contact

For help or privacy questions, email [support@orsini.org](mailto:support@orsini.org). Information you voluntarily send in a support message is used to respond to your request. Please do not include private browsing data, browser profiles, or screenshots containing personal information.

You can also use [GitHub Issues](https://github.com/brunorsini/tab-navigator/issues) for public reports. Security issues can be reported [privately](https://github.com/brunorsini/tab-navigator/security/advisories/new). Email providers and GitHub operate separately under their own privacy policies; contacting support is your choice.

Last updated December 1, 2026.
