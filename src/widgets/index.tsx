import { BuiltInPowerupCodes, declareIndexPlugin, type RNPlugin, WidgetLocation } from '@remnote/plugin-sdk';

// RemNote owns registrations. Only the latest activation may continue setup or handle a command.
let active: { plugin: RNPlugin } | undefined;

async function notify(plugin: RNPlugin, message: string) {
  try { await plugin.app.toast(message); } catch { /* The host may already be closing. */ }
}

declareIndexPlugin(async plugin => {
  const session = { plugin };
  active = session;
  try {
    await plugin.app.registerWidget('calendar', WidgetLocation.Popup, {
      dimensions: { width: 'min(420px, 92vw)', height: 'auto' }
    });
    if (active !== session) return;
    let dailyUnavailable = false;
    try {
      await plugin.app.registerWidget('daily', WidgetLocation.DocumentBelowTitle, {
        powerupFilter: BuiltInPowerupCodes.DailyDocument, dimensions: { height: 'auto' }
      });
    } catch {
      dailyUnavailable = true;
    }
    if (active !== session) return;
    await plugin.app.registerCommand({
      id: 'remnote-mood-calendar.open', name: 'Daily Mood Calendar',
      description: 'Open your mood calendar at today’s local date.',
      action: async () => {
        if (active !== session) return;
        try {
          await plugin.widget.openPopup('calendar', { today: true });
        } catch {
          if (active === session) await notify(plugin, 'Couldn’t open Daily Mood Calendar. Try again.');
        }
      }
    });
    if (dailyUnavailable && active === session) {
      await notify(plugin, 'The daily note button is unavailable. Use Daily Mood Calendar in the omnibar.');
    }
  } catch {
    if (active !== session) return;
    active = undefined;
    await notify(plugin, 'Daily Mood Calendar setup failed. Disable and re-enable the plugin to retry.');
  }
}, async plugin => {
  if (!plugin || active?.plugin === plugin) active = undefined;
});
