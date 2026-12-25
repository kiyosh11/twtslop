# Chrome Web Store: what to paste where

Upload: `dist/slop-shield-1.4.2.zip`

---

## Package / Store listing tab

**Name** (comes from the manifest): `Slop Shield â€” a quieter X`

**Summary** (comes from the manifest description, max 132 characters):
`Filter slop on X with shared GitHub lists, country and account rules, author badges, an allowlist, and optional auto-block.`

**Category:** Social Networking (under Lifestyle)  **Language:** English

**Description:**

```
Slop Shield makes your X (Twitter) timeline quieter. Posts from accounts you don't want to see are collapsed, hidden, or highlighted, right in your feed.

WHAT IT DOES
â€¢ Shared lists: follow a public JSON list on GitHub (AI slop, engagement bait, spam) that syncs automatically, plus your own personal list.
â€¢ Collapse, hide, or highlight: choose what happens to matching posts. Highlight keeps them visible with a short label saying why they matched.
â€¢ Country and region rules: match on the "Account based in" and "Connected via" facts X shows in its own About this account panel. Lookups are lazy: only authors you actually scroll to are checked, saved results are reused for seven days, and checks slow down to respect X's limits.
â€¢ Account rules (off by default): spot new accounts, default profile pictures, digit-heavy handles or names, very high following counts, and very high post counts, using facts X already sends with your feed. No extra requests.
â€¢ Author badges: see an author's region (with flag), connected-via country, X's Automated label, list category, and a cautious "maybe AI?" hint next to their name.
â€¢ Allowlist: accounts you allow are never hidden, collapsed, or auto-blocked.
â€¢ Blocking that you control: a one-click Block button on filtered posts, or optional auto-block that you turn on yourself. Queues can be paused or stopped at any time, and every block is verified.
â€¢ Posts caught: the popup shows how many posts were filtered and from which locations.
â€¢ Contribute back: prepare a GitHub pull request for the shared list, with reasons and evidence.

PRIVATE BY DESIGN
â€¢ No developer server, no analytics, no ads, no tracking.
â€¢ Everything is stored locally in Chrome.
â€¢ X requests use your existing X session in your own browser; no password, token, or cookie is stored or sent anywhere.
â€¢ The only other request is downloading the public list you choose from GitHub.

Auto-block is off by default and is never turned on without you.

Not affiliated with X Corp.
```

**Store icon:** `extension/icons/128.png`

**Screenshots:** upload `store/screenshots/slop-shield-1.png` â€¦ `slop-shield-4.png` (1280Ã—800). Regenerate them from the live preview: `node store/preview/server.cjs`, then open http://localhost:8790/.

---

## Privacy practices tab

**Single purpose description:**
```
Slop Shield filters posts on X (Twitter) from accounts matching the user's chosen lists and rules: it collapses, hides, or highlights those posts, shows author badges, and optionally helps the user block those accounts.
```

**Permission justifications:**

- **storage**:
  ```
  Saves the user's account lists, allowlist, preferences, observed author locations, and block history locally on the device.
  ```
- **alarms**:
  ```
  Schedules the automatic sync of the user's chosen GitHub list (every 1â€“24 hours, as the user sets it).
  ```
- **Host permission: https://x.com/*, https://www.x.com/***:
  ```
  The extension works only on X. Content scripts read the authors of posts in the timeline to collapse, hide, or highlight matching posts, show author badges, read the About this account location facts X displays, and carry out blocks the user asks for, using the user's existing X session.
  ```
- **Host permission: https://raw.githubusercontent.com/***:
  ```
  Downloads the public JSON account list the user chooses to follow (default: the twtslop list on GitHub). No user data is sent.
  ```

**Are you using remote code?** No, I am not using remote code.
(Every script is in the package. The GitHub list is plain JSON data and is never executed.)

**Data usage: what the extension collects.**
Tick **Website content**: it reads post authors, the location facts X displays, and post text, to filter posts and compute badges on the device. Leave everything else unticked: no personal identity info, health, financial, authentication, personal communications, location of the user, web history, or user activity tracking.

> If you'd rather be strict: the extension never sends this data off your device, but it does store observed author records locally, so ticking Website content is the honest choice.

**Certify all three:**
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** `https://kiyosh11.github.io/twtslop/privacy.html`

**Homepage URL** (Store listing â†’ Additional fields): `https://kiyosh11.github.io/twtslop/`  
**Support URL:** `https://github.com/kiyosh11/twtslop/issues`

---

## Distribution tab
- Visibility: Public (or Unlisted while you test)
- Regions: All regions
- Pricing: Free

## Account tab (one-time)
Contact email must be verified. Trader / non-trader declaration: non-trader if this is a free, non-commercial project.
