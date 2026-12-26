import { BuiltInPowerupCodes, declareIndexPlugin, WidgetLocation } from '@remnote/plugin-sdk';

// RemNote owns command and widget registrations for the index's lifetime.
let active: AbortController | undefined;
declareIndexPlugin(async plugin => {
  const session = new AbortController();
  active = session;
  await plugin.app.registerWidget('calendar', WidgetLocation.Popup, {
    dimensions: { width: 'min(420px, 92vw)', height: 'auto' }
  });
  if (session.signal.aborted) return;
  await plugin.app.registerWidget('daily', WidgetLocation.DocumentBelowTitle, {
    powerupFilter: BuiltInPowerupCodes.DailyDocument, dimensions: { height: 'auto' }
  });
  if (session.signal.aborted) return;
  await plugin.app.registerCommand({
    id: 'remnote-mood-calendar.open', name: 'Daily Mood Calendar',
    description: 'Open your mood calendar at today’s local date.',
    action: async () => {
      if (!session.signal.aborted) await plugin.widget.openPopup('calendar', { today: true });
    }
  });
}, async () => {
  active?.abort();
  active = undefined;
});
