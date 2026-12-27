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
  const warns = group => {
    const id = query(group).getAttribute('aria-describedby');
    return id && document.getElementById(id)?.textContent.includes('one tab or device');
  };
  check(warns('.choices'), 'Missing concurrent day edit notice');
  query('.settings').click();
  check(warns('fieldset'), 'Missing concurrent list edit notice');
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

  // A pointer on a heading sends keyboard focus to its nearest focusable ancestor.
  const press = (key, shiftKey = false) => document.activeElement.dispatchEvent(
    new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
  const closes = [];
  host.widget.closePopup = async restore => {
    closes.push(restore);
    await pause();
    throw Error('Synthetic host failure');
  };
  calendar();
  await until(() => query('.choices button[aria-disabled=false]'));
  query('.settings').click();
  const form = query('form');
  form.focus();
  check(document.activeElement === form && form.tabIndex === -1, 'Customize text cannot receive keyboard focus');
  press('Escape');
  check(!query('form') && !closes.length && document.activeElement === query('.settings'), 'Customize Escape must cancel only');
  const dialog = query('[role=dialog]');
  dialog.focus();
  check(document.activeElement === dialog && dialog.tabIndex === -1, 'Calendar text cannot receive keyboard focus');
  press('Tab', true);
  check(document.activeElement === query('.settings'), 'Shift+Tab escaped the dialog');
  dialog.focus();
  press('Escape');
  press('Escape');
  check(closes.length === 1 && closes[0], 'Expected one pending close that restores focus');
  release();
  await until(() => query('[role="alert"]'));
  check(!query('[role="alert"]').textContent.includes('Synthetic'), 'Close failure exposed host details');
  host.widget.closePopup = async restore => { closes.push(restore); };
  query('[aria-label="Close calendar"]').click();
  await frame();
  check(closes.length === 2 && closes[1] && !query('[role="alert"]'), 'Could not retry closing the popup');
  unmount();
}

const output = query('#result');
run().then(() => { output.textContent = 'PASS'; }, error => { output.textContent = 'FAIL: ' + error.message; });
