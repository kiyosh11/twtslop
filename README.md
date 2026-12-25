# twtslop

A community-maintained X account filter list used by **Slop Shield**. The list starts with six accounts selected by the maintainer; it is not an automated account classifier.

**[View the list](accounts.json)** · **[How to add an account](ADDING_ACCOUNTS.md)** · **[For AI tools](llms.txt)** · **[Raw JSON](https://raw.githubusercontent.com/kiyosh11/twtslop/main/accounts.json)**

## Use the list

Paste this URL into Slop Shield’s **Sources & sync** settings:

```text
https://raw.githubusercontent.com/kiyosh11/twtslop/main/accounts.json
```

Slop Shield already uses this source by default. Choose whether to collapse or hide matching posts, review blocks manually, or start an **Auto-block list** / **Auto-block selected** queue. Automatic queues confirm blocks on X and have pause, resume, and stop controls. Keep the queue’s X tab open and signed in.

**Auto-block after list updates** is a separate opt-in under **Sources & sync**, off by default. It applies eligible list accounts after updates, skips your allowlist, and remembers verified blocks per X account. Queues pause on errors or account changes. Stop disables this automatic option. Removing a list entry or adding an exception does not undo a block already applied on X.

## Countries, activity, and recorded blocks

**Countries & activity** lets you choose countries or regions, see detected locations and hidden/collapsed post counts, and choose a block prompt, automatic blocking, or profile links for manual blocking. It reads X’s **About this account** panel. Choose **Account based in**, **Connected via** (the app store country X displays), or both; when both are shown, choose **Either** or **Both**. Bio locations, flags, language, names, and profile text are not used. Automatic checks use X’s signed-in About this account response, are rate-limited, and can be turned off. Checks are lazy: only authors you scroll to are looked up, saved locations are reused for seven days, and lookups slow down as X's 50-per-15-minute allowance runs low. English labels are supported.

**Account rules** (off by default) match new accounts, default profile pictures, digit-heavy handles or display names, very high following counts and very high post counts. They use the join date, counts and avatar that X already sends with the posts you load (read by `x-data.js` in the page), so they make no extra requests. Allowlisted accounts are skipped and rules never auto-block.

**Matching posts** can be collapsed, hidden, or highlighted (kept visible with a label saying why). The popup sets all three match types at once and shows how many posts were caught, with top locations.

Region rules include **South Asia**, **Africa**, **Europe**, **Oceania**, **Middle East**, and other geographic groups. A region rule matches its exact X label, contained region labels, and the countries listed in its hover tooltip. For example, South Asia matches an account displaying either South Asia or India. Selecting India alone never guesses which country a broad South Asia observation belongs to. Group memberships are explicit application rules, not a claim that X publishes an official geographic taxonomy.

Matching location posts **hide completely by default**, independently of your list-post collapse preference. Select countries/regions and choose **Apply country & region rules**; the location switch and automatic checks turn on automatically and can be switched off. **Check all unknown** queues existing unknown authors through X’s About this account response. Unknown and expired observations (over seven days) stay visible; accuracy-flagged values are skipped unless you enable the option to include them. Each detected account shows its match or skip reason. **Check open X tabs** reapplies the saved rules, checks actual post visibility, and reports unmatched authors, posts revealed with **Show this post**, and tabs that need refreshing after an extension reload.

**Block history** provides search, filtering by your X account, and JSON export for blocks verified by the extension. It is a local record, not an import of every server-side X block; a block may have changed since verification.

Select recorded accounts and choose **Prepare PR from selected** to add reasons and public examples. The helper merges proposed entries into the latest GitHub JSON, then offers copy buttons and GitHub’s editor. Create a new branch (or fork) and submit the final PR on GitHub. No GitHub token is stored in the extension. Personal country rules are not uploaded to the shared list.

## Add or correct an account

Read the [account-addition policy](ADDING_ACCOUNTS.md), edit `accounts.json`, and open a pull request with a short explanation and public examples. Maintainers review additions. To request a correction or removal, open an issue or pull request identifying the handle and the change.

```json
{
  "handle": "example_handle",
  "category": "ai-slop",
  "reason": "A concise description of the repeated behavior"
}
```

Categories: `ai-slop`, `engagement-bait`, `spam`, and `other`. Being listed is a filtering preference, not a claim that an account is illegal or unsafe.

## Credits

Country flags: [flag-icons](https://github.com/lipis/flag-icons) by Panayiotis Lipiridis, MIT license (`extension/flags/LICENSE.txt`). Other icons are drawn for Slop Shield.
