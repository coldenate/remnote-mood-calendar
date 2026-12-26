import { host, unmount, widgets } from './widget-sdk.js';
import '../src/widgets/calendar.tsx';
import '../src/widgets/daily.tsx';

const [calendar, daily] = widgets;
const query = selector => document.querySelector(selector);
const check = (ok, message) => { if (!ok) throw Error(message); };
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));

async function until(ready) {
  for (let i = 0; i < 120; i++) {
    if (ready()) return;
    await frame();
  }
  throw Error('Timed out waiting for the fixture');
}

// Release a pending SDK call in the same turn as navigation or unmount.
async function run() {
  let writes = 0;
  host.storage.setSynced = async () => { writes++; };
  let release;
  const pause = () => new Promise(resolve => { release = resolve; });
  host.storage.getSynced = async key => {
    if (key.endsWith('2024-02')) return pause();
    if (key.endsWith('2024-03')) throw Error('Read failed');
  };
  calendar();
  await until(() => release);
  query('[aria-label="Next month"]').click();
  release({ 29: 'Great' });
  await until(() => query('[role="alert"]'));
  check(query('[role="status"]').textContent.includes('Unavailable'), 'Previous month leaked into March');
  check(query('[role="alert"] button'), 'Retry unavailable');
  unmount();

  host.storage.getSynced = async () => undefined;
  calendar();
  await until(() => query('.choices button[aria-disabled=false]'));
  release = undefined;
  host.storage.getSynced = pause;
  query('.choices button').click();
  await until(() => release);
  unmount();
  release();
  await frame();
  check(!writes, 'Closed calendar dispatched a write');

  let opened = false;
  release = undefined;
  host.rem.findOne = pause;
  host.widget.openPopup = async () => { opened = true; };
  daily();
  query('.mood-launcher button').click();
  await until(() => release);
  unmount();
  release({ hasPowerup: async () => true, getPowerupProperty: async () => '2024-02-29' });
  await frame();
  check(!opened, 'Removed daily button opened a popup');

  host.storage.getSynced = async () => undefined;
  release = undefined;
  host.storage.setSynced = async () => { await pause(); throw Error('Save failed'); };
  calendar();
  await until(() => query('.choices button[aria-disabled=false]'));
  query('.settings').click();
  query('.mood-row button').click();
  const save = query('[type=submit]');
  save.focus();
  save.click();
  await until(() => release);
  await frame();
  release();
  await until(() => query('[role="alert"]'));
  check(document.activeElement === save, 'Failed save lost keyboard focus');
  unmount();
}

const output = query('#result');
run().then(() => { output.textContent = 'PASS'; }, error => { output.textContent = 'FAIL: ' + error.message; });
