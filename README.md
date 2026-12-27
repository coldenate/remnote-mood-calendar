![Daily Mood Calendar: a smiling calendar](public/logo.svg)

# Daily Mood Calendar

Choose one mood for a day in RemNote. Review the month, correct an earlier day, or change the words and colors you use next time. The calendar lives in a plugin popup, not in your notes or RemNote’s built-in calendar.

**By coldenate · Desktop and web · Requires a RemNote client with local plugin support**

## Open your calendar

1. Install the built plugin using the instructions below. Open a daily document and click **Daily Mood Calendar** under its title. Or run **Daily Mood Calendar** in the omnibar to start at local today.
2. Check the full date under the grid. Select **Very low**, **Difficult**, **Okay**, **Good** or **Great**. Saving starts immediately. Allow a few seconds for **Saving…** to finish before closing the calendar or RemNote. A plain number means **Unrecorded**. A shape marks a recorded day. Select any day to read its label.
3. Use the month arrows to look back. Choose another mood to correct that day, or **Clear** to remove just that entry. **Today** returns to the current local date.

![Illustrated example: choose Good on May 8, rename it Calm with a teal hexagon, then record Calm on May 9. May 8 still displays Good with a green circle.](public/walkthrough.svg)

## Make the choices yours

Open **Customize moods**. For example, rename **Good** to **Calm**, choose **Teal · Hexagon**, then **Save moods**. The next day you can choose Calm. Yesterday’s Good stays Good, even if you remove that choice. An older entry that no longer matches the list says **Saved with an earlier mood list**. Reusing a removed name creates a new choice, not a link to the old one.

- **+ Add mood** creates a new row; **−** removes a row. Keep 2–7 moods. Names must be distinct ignoring case, visible, and at most 18 input characters. Some symbols count as two. Avoid calendar status words such as *Unrecorded* and *Clear*.
- Pick from seven color and shape pairs with light and dark variants. Use different pairs if you want to distinguish days at a glance. Labels remain available even if you reuse a color.
- **Cancel** discards the draft. **Restore defaults** followed by **Save moods** restores the five original choices, not the recorded days. Existing Difficult, Okay and Good entries from version 1.0 keep their meanings.

**Keyboard:** Tab to the selected day. Left/Right moves one day and Up/Down moves one week, including across months. Tab through Clear and the mood buttons; press Enter or Space to choose. Tab to Customize moods to edit the list. Escape in the form cancels editing; Escape in the calendar closes the popup.

## Install locally

This project does not require a marketplace listing. If your client offers local ZIP installation under **Settings → Plugins**, choose the built `PluginZip.zip`, review the read permissions and enable the plugin. A source ZIP is not installable. Mobile is not enabled.

To build from the standalone source, use Node.js 22.15 or later and npm. From the directory containing `package.json`:

```sh
root="$(pwd -P)"
npm --prefix "$root" ci
npm --prefix "$root" run typecheck
npm --prefix "$root" test
npm --prefix "$root" run validate
npm --prefix "$root" run build
```

Validation uses the pinned RemNote SDK. Build writes `PluginZip.zip` and `dist/`. For local development, if available, serve **only** `dist/` on a loopback HTTP server and enter its URL in **Settings → Plugins → Build → Develop from localhost**. Keep that server running while developing.

## What gets stored

The sandbox requests **Read** for the Daily Document powerup and **Read** for knowledge base information. Opening from a daily note checks that document’s date property, not its title. The knowledge base ID separates your data. There are no document writes, note scans, analytics, exports or external services.

Your mood list and recorded days live in **RemNote’s synced user plugin storage**. Each knowledge base has its own list. Edits to different days are saved separately so one day’s change cannot replace another day’s entry. Each day keeps the choice, including its original name and color when customized. There is no journal text field. Names can sync with your account, so avoid sensitive details. This is not a separate encrypted vault.

Opening reads the list and displayed month. Older monthly records remain readable. Each month loads its older record and the 28–31 possible dates in small batches. A new entry takes precedence over an older value. Browsing doesn’t save anything or create daily notes. Calendar dates stay fixed across time zones. After midnight choose **Today** again. The calendar makes no health assessments.

## Recover overlapping saves

After editing, wait for **Saving…** to finish. If another tab was open, let it finish too and reopen the calendar. A stale save can be refused. If two different edits were recorded, the calendar keeps them for review.

- Select a day marked **!**. Choose the entry to keep, or **Keep day cleared** if one edit was a clear. Edits to other days stay in place.
- For competing lists, review the names and colors. Choose **Keep list** for the complete list you want. Historical entries keep their original labels.
- Choosing a version discards the other displayed versions of that item. Close the calendar before choosing to decide later. After choosing, wait a few seconds for confirmation before closing RemNote. An interrupted shutdown can bring back the prompt. If the versions change while you’re deciding, reopen and review them again.

The calendar uses separate revisions and a limited set of indexes for the month and list in the same synced storage. Each popup writes to a random subset of those indexes so two overlapping edits can both be found. This adds storage calls. After the last write, the calendar waits 3.5 seconds and checks the saved state again. Closing the browser before confirmation can interrupt a save. Use one tab or device at a time when possible. RemNote does not provide an atomic save across tabs. Recovery depends on the host delivering the writes and the writers having distinct index sets. Multiple offline devices, more than two simultaneous editors and interrupted sync can still lose changes.

## Troubleshooting and removal

- **Missing button or unverified date?** Run the omnibar command and select the date explicitly. A title alone cannot identify a daily document.
- **Read or save error?** Retry a failed month read, or close and reopen in the intended knowledge base before editing again. Unreadable months are not treated as empty.
- **Upgrading?** Use this build on all devices before editing. Earlier builds cannot show conflicting versions. Builds that saved a whole month at once cannot see separate day edits or clears. They may display outdated values. An older value can remain in the monthly record when you replace it.
- **Remove data.** Resolve any conflicts first. Clear each marked day in each relevant month and knowledge base. Clear also tries to remove an older copy of that date. If you see a removal warning, press Clear again while the dialog is still open. Restore and save the defaults to replace custom settings. Empty month records, revision IDs, cleared-date markers and a marker for each retired edit can remain. Then disable or uninstall in **Settings → Plugins**. Uninstalling alone is not a data-deletion method.

## License

The project is `UNLICENSED`; no general license is granted for its original code or artwork. Bundled dependencies retain their respective licenses. See [third-party notices](THIRD_PARTY_NOTICES.txt).
