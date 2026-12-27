import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';

const { code } = transformSync(readFileSync('src/widgets/index.tsx', 'utf8'), { loader: 'tsx', format: 'cjs' });

function host() {
  const calls: string[] = [];
  const commands: (() => Promise<void>)[] = [];
  const alerts: string[] = [];
  const plugin = {
    app: {
      async registerWidget(name: string) { calls.push(name); },
      async registerCommand(command: { action: () => Promise<void> }) {
        // The SDK stores the callback before awaiting host registration.
        commands.push(command.action);
        calls.push('command');
      },
      async toast(message: string) { alerts.push(message); }
    },
    widget: {
      async openPopup(name: string, data: { today: boolean }) { calls.push(`open ${name} ${data.today}`); }
    }
  };
  return { plugin, calls, commands, alerts };
}

type Lifecycle = (plugin: ReturnType<typeof host>['plugin']) => Promise<void>;

function index() {
  let activate!: Lifecycle;
  let deactivate!: Lifecycle;
  const sdk = {
    BuiltInPowerupCodes: { DailyDocument: 'd' }, WidgetLocation: { Popup: 'Popup', DocumentBelowTitle: 'DocumentBelowTitle' },
    declareIndexPlugin(start: Lifecycle, stop: Lifecycle) { activate = start; deactivate = stop; }
  };
  runInNewContext(code, { AbortController, require: (name: string) => {
    assert.equal(name, '@remnote/plugin-sdk');
    return sdk;
  } });
  return { activate, deactivate };
}

test('duplicate activation retires earlier callbacks, including after disable', async () => {
  const { activate, deactivate } = index();
  const { plugin, commands, calls } = host();
  await activate(plugin);
  await activate(plugin);
  await commands[0]();
  await commands[1]();
  await deactivate(plugin);
  await commands[0]();
  await commands[1]();
  assert.deepEqual(calls.filter(x => x.startsWith('open')), ['open calendar true']);
});

test('interrupted registration cannot resume after replacement or disable', async () => {
  const stages = ['calendar', 'daily', 'command'];
  for (const stage of stages) {
    for (const replace of [false, true]) {
      const { activate, deactivate } = index();
      const first = host(), next = host();
      let resume!: () => void;
      const pending = new Promise<void>(resolve => { resume = resolve; });
      const { registerWidget, registerCommand } = first.plugin.app;
      first.plugin.app.registerWidget = async name => {
        await registerWidget(name);
        if (name === stage) await pending;
      };
      first.plugin.app.registerCommand = async command => {
        await registerCommand(command);
        if (stage === 'command') await pending;
      };
      const starting = activate(first.plugin);
      await new Promise<void>(resolve => setImmediate(resolve));
      const before = stages.slice(0, stages.indexOf(stage) + 1);
      assert.deepEqual(first.calls, before);
      if (replace) await activate(next.plugin);
      await deactivate(first.plugin);
      resume();
      await starting;
      for (const command of first.commands) await command();
      assert.deepEqual(first.calls, before);
      if (replace) {
        await next.commands[0]();
        assert.equal(next.calls.at(-1), 'open calendar true');
      }
    }
  }
});

test('a rejected popup gives one generic warning, can retry, and a rejected warning is contained', async () => {
  const { activate } = index();
  const { plugin, commands, alerts, calls } = host();
  await activate(plugin);
  const open = plugin.widget.openPopup;
  plugin.widget.openPopup = async () => { throw Error('Private details'); };
  await commands[0]();
  assert.equal(alerts.length, 1);
  assert.doesNotMatch(alerts[0], /Private details/);
  plugin.app.toast = async () => { throw Error('Host closed'); };
  await commands[0]();
  plugin.widget.openPopup = open;
  await commands[0]();
  assert.equal(calls.at(-1), 'open calendar true');
});

test('an open or registration rejected after disable is silent', async () => {
  for (const opening of [false, true]) {
    const { activate, deactivate } = index();
    const { plugin, commands, alerts } = host();
    let reject!: () => void;
    const pending = new Promise<void>((_, fail) => { reject = () => fail(Error('Disconnected')); });
    if (opening) {
      await activate(plugin);
      plugin.widget.openPopup = () => pending;
    } else plugin.app.registerWidget = () => pending;
    const action = opening ? commands[0]() : activate(plugin);
    await deactivate(plugin);
    reject();
    await action;
    assert.equal(alerts.length, 0);
  }
});

test('failed startup warns and invalidates any installed command callback', async () => {
  for (const stage of ['calendar', 'command']) {
    const { activate } = index();
    const { plugin, alerts, commands, calls } = host();
    const fail = () => { throw Error('Private details'); };
    if (stage === 'calendar') plugin.app.registerWidget = async () => fail();
    else {
      const register = plugin.app.registerCommand;
      plugin.app.registerCommand = async command => { await register(command); fail(); };
    }
    await activate(plugin);
    assert.equal(alerts.length, 1);
    assert.doesNotMatch(alerts[0], /Private details/);
    for (const command of commands) await command();
    assert.equal(calls.some(x => x.startsWith('open')), false);
  }
});

test('a missing daily button still allows the omnibar command', async () => {
  const { activate } = index();
  const { plugin, alerts, commands, calls } = host();
  plugin.app.registerWidget = async name => { if (name === 'daily') throw Error('Unavailable'); };
  await activate(plugin);
  assert.equal(alerts.length, 1);
  await commands[0]();
  assert.equal(calls.at(-1), 'open calendar true');
});
