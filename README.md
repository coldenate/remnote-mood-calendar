# Daily Mood Calendar

[![Install from the RemNote marketplace](https://raw.githubusercontent.com/coldenate/remnote-mood-calendar/main/.github/badges/remnote.svg)](https://www.remnote.com/plugins/remnote-mood-calendar) [![GitHub release v1.1.0](https://raw.githubusercontent.com/coldenate/remnote-mood-calendar/main/.github/badges/v1.1.0.svg)](https://github.com/coldenate/remnote-mood-calendar/releases/tag/v1.1.0)

Record one mood for a day and see the month at a glance. Each entry has a shape and a color. Select a date to read its label, change your choice or clear it.

[Install from the RemNote marketplace](https://www.remnote.com/plugins/remnote-mood-calendar) or search for **Daily Mood Calendar** in **Settings → Plugins**.

## Record your first day

1. In RemNote on desktop or web, run **Daily Mood Calendar** from the omnibar to open today. On a daily document, use the button below its title to open that date.
2. Check the full date below the grid, then choose a mood. **Wait for Saving… to finish** before closing the calendar or leaving RemNote.
3. Use the month arrows to look back. A plain number means **Unrecorded**. Pick another mood to correct a day or **Clear** to remove its entry. **Today** returns to your current local date, including after midnight.

![December in RemNote Guest. Recorded days have colored shapes. December 15 is selected and shows Good below the grid.](public/screenshot.png)

**Keyboard controls** — Tab to the selected day. Left and Right move by one day, Up and Down by one week, even across months. Tab to a mood and press Enter or Space to save. Escape cancels an open form or closes the calendar.

## Make the labels yours

Open **Customize moods**, rename **Good** to **Calm**, pick **Teal · Hexagon** and choose **Save moods**. Earlier days still say Good and keep their original shape and color. **Saved with an earlier mood list** identifies a choice that has changed or been removed.

- Use **+ Add mood** and **−** to keep two to seven moods. Use distinct names of up to 18 characters each. Some symbols count twice. Avoid reserved labels such as *Clear* and *Unrecorded*.
- Choose from seven color and shape pairs. Different shapes help distinguish days when colors look similar.
- **Cancel** discards the draft. **Restore defaults** followed by **Save moods** restores the original five choices and leaves earlier entries intact.

## If two tabs save at once

Use one tab or device at a time when possible. A save includes a 3.5-second wait before the final check. A stale edit may be refused. If two tabs were open, wait for both to finish and reopen the calendar.

- Select a day marked **!** and choose the entry to keep. **Keep day cleared** preserves a deletion.
- For competing mood lists, compare all the labels and colors before choosing **Keep list**.
- Choosing a version discards the other displayed versions of that item. Close without choosing to decide later. If the versions change, reopen and review them again.

RemNote sync can deliver writes separately. The calendar saves days independently and keeps revisions to help recover overlapping changes. Recovery depends on both writes and their indexes surviving. Closing early, offline edits, overlapping index choices or more than two simultaneous editors can still cause lost changes.

## Privacy and data removal

Moods and custom labels use **RemNote’s synced user plugin storage**, separated by knowledge base. Avoid sensitive names. The plugin has no journal field or separate encrypted vault. It sends no data to third-party services.

The sandbox requests read access to the **Daily Document** powerup for dates and **KnowledgeBaseInfo** for the knowledge base ID. Opening a month reads its saved data. It never scans or edits your notes. Dates stay fixed when you travel.

- **Missing button or uncertain date?** Open the omnibar command and select the date yourself. If a read fails, retry or reopen the calendar in the correct knowledge base.
- **Upgrading?** Update all devices before editing. Older monthly records stay readable. Newer day entries take precedence. Older builds can show stale values and cannot display competing revisions.
- **Removing your data?** Resolve conflicts, then clear each marked date in each knowledge base. Clear also tries to remove older copies of that day. If warned, press Clear again before closing. Restore and save the default moods. Empty records, revision IDs and markers for cleared or retired edits may remain. Uninstalling through **Settings → Plugins** alone does not erase saved data.

## Support and license

[Report an issue](https://github.com/coldenate/remnote-mood-calendar/issues) · [Version history](https://github.com/coldenate/remnote-mood-calendar/blob/main/CHANGELOG.md)

Copyright © 2026 coldenate. This plugin is available under the [MIT License](LICENSE.txt). Bundled dependencies retain their own licenses. See the [third-party notices](THIRD_PARTY_NOTICES.txt).
