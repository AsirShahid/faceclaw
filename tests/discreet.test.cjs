// CrossPlay: discreet mode (app/crossplay/discreet*.ts). What the mode limits,
// that it changes none of the wearer's own settings, what it costs while it is
// off, and that the controller and the Settings app ask it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { loader } = require('./helpers/load-typescript.cjs');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const code = (file) => read(file).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

function loadAlone(file) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports, console, require(name) { assert.fail(`Unexpected import ${name} in ${file}`); } });
  return exports;
}

const rules = loadAlone('app/crossplay/discreet.ts');
const mode = (over = {}) => ({ on: true, brightness: 10, timeoutMs: 15_000, popups: false, headTilt: false, ...over });
const OFF = mode({ on: false });
const auto = (over = {}) => ({ auto: true, level: 50, minimum: 20, maximum: 100, curve: '0:0,100:100', fadeMs: 300, ...over });
const fixed = (level) => auto({ auto: false, level });

test('with the mode off nothing is changed', () => {
  const preferences = fixed(80);
  assert.equal(rules.limitBrightness(preferences, OFF), preferences);
  assert.equal(rules.limitScreenTimeoutMs(180_000, OFF), 180_000);
  assert.equal(rules.limitScreenTimeoutMs(null, OFF), null);
  assert.equal(rules.ignoresHeadTilt(OFF), false);
});

test('a fixed brightness is held to the limit, and a lower one of the wearer\'s own is kept', () => {
  assert.equal(rules.limitBrightness(fixed(80), mode()).level, 10);
  assert.equal(rules.limitBrightness(fixed(10), mode()).level, 10);
  assert.equal(rules.limitBrightness(fixed(2), mode()).level, 2);
  assert.equal(rules.limitBrightness(fixed(80), mode({ brightness: 30 })).level, 30);
});

test('Auto keeps following the light, in a range that ends at the limit', () => {
  const limited = rules.limitBrightness(auto(), mode());
  assert.deepEqual({ ...limited }, auto({ level: 10, minimum: 10, maximum: 10 }));
  // A range that starts below the limit keeps its start.
  const low = rules.limitBrightness(auto({ minimum: 2, maximum: 60 }), mode({ brightness: 20 }));
  assert.deepEqual([low.auto, low.minimum, low.maximum], [true, 2, 20]);
  // A range wholly below the limit is the wearer's own.
  const own = rules.limitBrightness(auto({ minimum: 2, maximum: 5 }), mode());
  assert.deepEqual([own.minimum, own.maximum], [2, 5]);
});

test('the wearer\'s preferences are not written to: the limited ones are a copy', () => {
  const preferences = fixed(80);
  const limited = rules.limitBrightness(preferences, mode());
  assert.notEqual(limited, preferences);
  assert.equal(preferences.level, 80);
  assert.equal(limited.curve, preferences.curve);
  assert.equal(limited.fadeMs, preferences.fadeMs);
});

test('the display turns off sooner, never later, and Never becomes the limit', () => {
  assert.equal(rules.limitScreenTimeoutMs(30_000, mode()), 15_000);
  assert.equal(rules.limitScreenTimeoutMs(180_000, mode({ timeoutMs: 5_000 })), 5_000);
  assert.equal(rules.limitScreenTimeoutMs(null, mode()), 15_000);
  // A shorter timeout of the wearer's own, or the lock screen's, stands.
  assert.equal(rules.limitScreenTimeoutMs(15_000, mode({ timeoutMs: 30_000 })), 15_000);
});

test('a tilt of the head does not wake the display, unless its switch allows it', () => {
  assert.equal(rules.ignoresHeadTilt(mode()), true);
  assert.equal(rules.ignoresHeadTilt(mode({ headTilt: true })), false);
});

/** shouldPopUpNewNotification as it is written in dashboard-settings.ts, over a settings store of the test's own. */
function popsUp(stored, display = '15s') {
  const file = ts.createSourceFile('settings.ts', read('app/ui/dashboard-settings.ts'), ts.ScriptTarget.Latest, true);
  const source = file.statements
    .find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'shouldPopUpNewNotification')
    .getText(file);
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, {
    exports,
    getBooleanSetting: (key, fallback) => (key in stored ? stored[key] : fallback),
    newNotificationDisplaySetting: { get: () => display },
    shouldShowNotificationOnGlasses: (packageName) => packageName !== 'muted.app',
  });
  return exports.shouldPopUpNewNotification;
}

test('a new notification does not light the display in discreet mode, unless its switch allows it', () => {
  // The keys are the ones the menu writes, so the two files cannot drift apart unnoticed.
  const { on, popups } = rules.DISCREET_KEYS;
  assert.equal(popsUp({})('mail.app'), true);
  assert.equal(popsUp({ [on]: true })('mail.app'), false);
  assert.equal(popsUp({ [on]: true, [popups]: true })('mail.app'), true);
  // The switch means nothing while the mode is off.
  assert.equal(popsUp({ [popups]: false })('mail.app'), true);
  // What was kept off the display before stays off it.
  assert.equal(popsUp({ [on]: true, [popups]: true }, 'off')('mail.app'), false);
  assert.equal(popsUp({ [on]: true, [popups]: true })('muted.app'), false);
  assert.equal(popsUp({})('muted.app'), false);
});

test('what is stored reads as a limit, and anything else as the default', () => {
  assert.deepEqual([...rules.DISCREET_BRIGHTNESS_VALUES], ['2', '5', '10', '20', '30']);
  assert.equal(rules.DISCREET_BRIGHTNESS_DEFAULT, '10');
  for (const value of rules.DISCREET_BRIGHTNESS_VALUES) assert.equal(rules.discreetBrightnessLimit(value), Number(value));
  for (const bad of ['', '100', 'auto', null, undefined, '7']) assert.equal(rules.discreetBrightnessLimit(bad), 10, String(bad));
  assert.deepEqual([...rules.DISCREET_TIMEOUT_VALUES], ['5s', '10s', '15s', '30s']);
  assert.equal(rules.DISCREET_TIMEOUT_DEFAULT, '15s');
  assert.deepEqual(Array.from(rules.DISCREET_TIMEOUT_VALUES, (value) => rules.discreetTimeoutLimitMs(value)), [5_000, 10_000, 15_000, 30_000]);
  for (const bad of ['', '1m', 'never', null, undefined, '15']) assert.equal(rules.discreetTimeoutLimitMs(bad), 15_000, String(bad));
});

test('the device log gets a line when the mode changes, and off at the start is not news', () => {
  const news = new rules.DiscreetNews();
  assert.equal(news.next(OFF), null);
  assert.equal(news.next(OFF), null);
  assert.equal(news.next(mode()), 'DISCREET on brightness<=10 timeout<=15s popups=off head-tilt=off');
  assert.equal(news.next(mode()), null);
  assert.equal(news.next(mode({ brightness: 2, popups: true })), 'DISCREET on brightness<=2 timeout<=15s popups=on head-tilt=off');
  assert.equal(news.next(OFF), 'DISCREET off');
  // On at the start is news: the app came up with the mode already on.
  assert.equal(new rules.DiscreetNews().next(mode({ timeoutMs: 5_000, headTilt: true })),
    'DISCREET on brightness<=10 timeout<=5s popups=off head-tilt=on');
});

/** discreet-runtime.ts over a settings store of the test's own, counting what it reads. */
function runtime(stored = {}) {
  const env = { stored: { ...stored }, reads: [], logged: [] };
  const get = (key, fallback) => {
    env.reads.push(key);
    return key in env.stored ? env.stored[key] : fallback;
  };
  const load = loader({}, {
    '../native/settings-store': { getBooleanSetting: get, getStringSetting: get },
    './device-log-runtime': { noteDeviceLog: (line) => env.logged.push(line) },
  });
  env.api = load('app/crossplay/discreet-runtime.ts');
  return env;
}

test('with the mode off, each question the controller asks costs one read of the settings', () => {
  const env = runtime();
  const preferences = fixed(80);
  assert.equal(env.api.discreetBrightness(preferences), preferences);
  assert.equal(env.api.discreetScreenTimeoutMs(30_000), 30_000);
  assert.equal(env.api.discreetScreenTimeoutMs(null), null);
  assert.equal(env.api.discreetIgnoresHeadTilt(), false);
  assert.deepEqual(env.reads, Array(4).fill('crossplay.discreet.on'));
  assert.deepEqual(env.logged, []);
});

test('with the mode on, the controller is given the limits as they are set', () => {
  const env = runtime({ 'crossplay.discreet.on': true });
  assert.equal(env.api.discreetBrightness(fixed(80)).level, 10);
  assert.equal(env.api.discreetScreenTimeoutMs(30_000), 15_000);
  assert.equal(env.api.discreetIgnoresHeadTilt(), true);
  Object.assign(env.stored, {
    'crossplay.discreet.brightness': '2', 'crossplay.discreet.timeout': '5s',
    'crossplay.discreet.popups': true, 'crossplay.discreet.headTilt': true,
  });
  assert.equal(env.api.discreetBrightness(fixed(80)).level, 2);
  assert.equal(env.api.discreetScreenTimeoutMs(null), 5_000);
  assert.equal(env.api.discreetIgnoresHeadTilt(), false);
  // Turned off again, everything is the wearer's own.
  env.stored['crossplay.discreet.on'] = false;
  assert.equal(env.api.discreetBrightness(fixed(80)).level, 80);
  assert.equal(env.api.discreetScreenTimeoutMs(null), null);
  assert.deepEqual(env.logged, [
    'DISCREET on brightness<=10 timeout<=15s popups=off head-tilt=off',
    'DISCREET on brightness<=2 timeout<=5s popups=on head-tilt=on',
    'DISCREET off',
  ]);
});

test('the mode reads settings and writes none, sends the glasses nothing and runs no timer', () => {
  for (const file of ['app/crossplay/discreet.ts', 'app/crossplay/discreet-runtime.ts']) {
    const source = code(file);
    assert.doesNotMatch(source, /setBooleanSetting|setStringSetting|\.set\(/, `${file} writes a setting`);
    assert.doesNotMatch(source, /setInterval|setTimeout/, `${file} starts a timer`);
    assert.doesNotMatch(source, /communicator|transport|sendCommand|configureBrightness/i, `${file} talks to the glasses`);
  }
  assert.doesNotMatch(read('app/crossplay/discreet.ts'), /^\s*import\s/m);
});

/** discreet-menu.ts with the settings classes and the menu replaced by ones that only record. */
function menu() {
  const env = { settings: [], opened: [] };
  class Setting {
    constructor(options) {
      Object.assign(this, options);
      env.settings.push(this);
    }
  }
  const load = loader({}, {
    '../ui/dashboard-settings': {
      ConfigSettingBoolean: Setting,
      ConfigSettingEnum: Setting,
      toggleSettingMenuItem: (setting) => ({ label: setting.label, kind: 'toggle', key: setting.storageKey }),
      enumSettingMenuItem: (setting) => ({ label: setting.label, kind: 'choice', key: setting.storageKey }),
    },
    '../ui/menu': {
      submenuItem: (label, onSelect, options) => ({ label, onSelect, kind: 'menu', ...options }),
      openModalMenu: (ctx, title, items) => env.opened.push({ title, items }),
    },
  });
  env.api = load('app/crossplay/discreet-menu.ts');
  return env;
}

test('Settings > Display gets the switch and its options, all off or at their defaults', () => {
  const env = menu();
  const rows = env.api.discreetMenuItems();
  assert.deepEqual(Array.from(rows, (row) => [row.label, row.kind]), [['Discreet mode', 'toggle'], ['Discreet options', 'menu']]);
  assert.equal(rows[0].key, 'crossplay.discreet.on');
  rows[1].onSelect({});
  assert.equal(env.opened.length, 1);
  assert.equal(env.opened[0].title, 'Discreet options');
  assert.deepEqual(Array.from(env.opened[0].items, (row) => [row.label, row.kind, row.key]), [
    ['Brightest allowed', 'choice', 'crossplay.discreet.brightness'],
    ['Screen off after', 'choice', 'crossplay.discreet.timeout'],
    ['Notifications pop up', 'toggle', 'crossplay.discreet.popups'],
    ['Head tilt wakes', 'toggle', 'crossplay.discreet.headTilt'],
  ]);
  assert.deepEqual(Array.from(env.settings, (setting) => [setting.storageKey, setting.defaultValue]), [
    ['crossplay.discreet.on', false],
    ['crossplay.discreet.brightness', '10'],
    ['crossplay.discreet.timeout', '15s'],
    ['crossplay.discreet.popups', false],
    ['crossplay.discreet.headTilt', false],
  ]);
  // The fork's settings stay out of the statistics, which go to upstream's server.
  for (const setting of env.settings) assert.equal(setting.reportInAnalytics, false, setting.storageKey);
  for (const setting of env.settings) assert.ok(setting.description.length > 40, setting.storageKey);
  // The menu and the rules agree on the keys and the choices.
  const keys = Object.values(rules.DISCREET_KEYS);
  assert.deepEqual(Array.from(env.settings, (setting) => setting.storageKey), keys);
  assert.deepEqual([...env.settings[1].values], [...rules.DISCREET_BRIGHTNESS_VALUES]);
  assert.deepEqual([...env.settings[2].values], [...rules.DISCREET_TIMEOUT_VALUES]);
});

test('the controller asks the mode for the brightness, the screen timeout and a head tilt', () => {
  const controller = read('app/g2/dashboard-controller.ts');
  // Every brightness sent to the glasses goes through the limit.
  assert.equal((controller.match(/getBrightnessPreferences\(\)/g) ?? []).length, 2);
  assert.equal((controller.match(/discreetBrightness\(getBrightnessPreferences\(\)\)/g) ?? []).length, 2);
  assert.match(controller, /configureBrightness\(discreetBrightness\(getBrightnessPreferences\(\)\)\)/);
  assert.match(controller,
    /getScreenTimeoutMs: \(\) =>\s*discreetScreenTimeoutMs\(this\.glassesLocked \? LOCK_SCREEN_TIMEOUT_MS : screenTimeoutSettingToMs\(screenTimeoutSetting\.get\(\)\)\),/);
  // A head tilt is dropped before anything acts on it.
  const input = controller.slice(controller.indexOf('private async handleInputEvent('));
  const dropped = input.indexOf(
    'if (inputEvent.type === "display-wake" && event.eventType === OsEventTypeList.HEAD_UP_EVENT && discreetIgnoresHeadTilt()) return;');
  assert.ok(dropped > 0, 'a head tilt is not dropped');
  assert.ok(dropped > input.indexOf('if (!acceptInput(inputEvent)) return;'));
  assert.ok(dropped < input.indexOf('if (this.glassesLocked) {'), 'a locked display would still wake');
  assert.ok(dropped < input.indexOf('this.glanceEventFor(inputEvent, event)'), 'the Glanceboard would still show');
});

test('the Settings app lists the mode under Display', () => {
  const menus = read('app/ui/dashboard/settings-menus.ts');
  const display = menus.slice(menus.indexOf('label: "Display"'), menus.indexOf('toggleSettingMenuItem(lockScreenEnabledSetting)'));
  assert.match(display, /enumSettingMenuItem\(screenTimeoutSetting[\s\S]*\.\.\.discreetMenuItems\(\),/);
});
