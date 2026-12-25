# Slop Shield privacy policy

Slop Shield does not operate a server, collect analytics, sell data, or send your browsing activity to its developer.

Account lists, your chosen public GitHub URL, preferences, allowlist exceptions, and verified block history are stored locally using Chrome extension storage. Block history records public handles per signed-in X account to avoid repeating scheduled blocks. Queues and progress are stored in Chrome’s session storage. Closing an automatic queue’s X tab pauses it; a full browser restart clears session storage. Removing the extension removes its stored data.

The extension also stores up to 8,000 observed author records locally, including the explicitly displayed **Account based in** and **Connected via** values when available, observation timestamps, accuracy warnings, X's "Automated" label when shown, and hidden/collapsed/highlighted post counts. Counts reflect recorded filtering events, not a complete audit of all X activity. Country preferences and observations are not sent to GitHub or the extension developer. Unknown locations are not inferred from text, language, names, flags, or profile bios.

If location checks are enabled, the content script asks X for the same **About this account** response the signed-in web app uses, one account at a time and rate-limited. The request is same-origin and uses your existing X session; no X password, token, or cookie is stored or sent to the developer. Automatic checks can be stopped from the dashboard. Manual **Check location** uses the same response and does not open a profile tab. Unavailable fields remain unknown.

When a GitHub source is configured, the extension fetches that public JSON file from `raw.githubusercontent.com`, manually or on a schedule. GitHub receives the usual network request information, including your IP address and requested file path, subject to GitHub’s privacy policy. No X credentials, cookies, authorization tokens, personal list, or allowlist are included in these requests.

On x.com, the content script reads the author handles of rendered timeline posts to apply local filtering. Manual review opens X’s native block dialog for you to confirm. If you start an auto-block queue or enable automatic blocking after list updates, the extension opens profiles and confirms blocks using your signed-in X session. It checks the profile and signed-in account, skips allowlist exceptions, verifies X’s Unblock action, and pauses on errors. You can pause or stop a queue from the dashboard. No X session credentials or post content are transmitted to the extension’s developer.

Permissions are limited to `storage`, `alarms`, x.com (including www.x.com), and `raw.githubusercontent.com`. X access supports post filtering and the review helper; GitHub access downloads list data. No clipboard, downloads, notifications, browsing history, cookies, or broad all-sites permission is requested.

You can remove personal entries, clear the personal list, remove allowlist exceptions, and disconnect the GitHub list in the dashboard. Exported JSON includes your full account library; choose where to share it yourself.

Block-history exports include the recorded blocked handles and the X account that observed or applied the blocks. The PR helper instead includes only the proposed account entries, reasons, evidence links, and notes supplied by the contributor. It reads the latest public twtslop JSON, prepares a file and description locally, and opens GitHub's editor. The user performs final publishing on GitHub; the extension stores no GitHub token and does not automatically publish observations, personal country rules, or the user's X account handles.

**Author badges** next to names are built locally from these stored records, your list, and a simple on-device text check of posts you have loaded ("maybe AI?"). Post text is read only in the page to compute that guess; it is not stored or sent anywhere.

**Account rules** (off by default) use facts X already sends to your browser with the posts you load: handle, display name, join date, following and post counts, and whether the avatar is X's default. A page script (`x-data.js`) reads these from X's own responses and passes them to the content script in the same tab. They are kept in memory only, never stored and never sent anywhere, and no extra requests are made for them.

To record blocks per X account, the extension identifies the signed-in handle from the page, or from X's own account list endpoint (`account/multi/list.json`) using your existing session. Only the handle is kept, locally.

Location rules can match explicit broad regions as well as countries. Region membership is visible in the picker tooltip and is used only as a filtering rule; the extension does not relabel a region-only observation as a specific country. Feed diagnostics inspect only accessible X tabs and display counts and extension status locally. They are not sent to GitHub or the developer.

This policy describes version 1.4.2. Last updated December 25, 2026.
