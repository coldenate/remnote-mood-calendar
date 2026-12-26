import { useLayoutEffect, useRef, useState } from 'react';
import { BuiltInPowerupCodes, renderWidget, usePlugin, WidgetLocation } from '@remnote/plugin-sdk';
import { parseDay } from '../calendar.ts';

function Daily() {
  const plugin = usePlugin();
  const active = useRef(true);
  const [status, setStatus] = useState<'ready' | 'opening' | 'error'>('ready');
  useLayoutEffect(() => () => { active.current = false; }, []);

  async function open() {
    if (status === 'opening') return;
    setStatus('opening');
    try {
      const { documentId } = await plugin.widget.getWidgetContext<WidgetLocation.DocumentBelowTitle>();
      if (!active.current) return;
      const rem = await plugin.rem.findOne(documentId);
      if (!active.current) return;
      const code = BuiltInPowerupCodes.DailyDocument;
      const date = rem && await rem.hasPowerup(code) && active.current ?
        await rem.getPowerupProperty(code, 'Date') : undefined;
      if (!active.current) return;
      await plugin.widget.openPopup('calendar', { date: parseDay(date) ? date : null });
      if (active.current) setStatus('ready');
    } catch {
      if (active.current) setStatus('error');
    }
  }

  return <div className="mood-launcher">
    <button onClick={open} aria-disabled={status === 'opening'}>
      <img src="./logo.svg" alt="" width="20" height="20" /> Daily Mood Calendar
    </button>
    {status === 'error' && <span role="alert">Couldn’t open this note. Try the Daily Mood Calendar command.</span>}
  </div>;
}
renderWidget(Daily);
