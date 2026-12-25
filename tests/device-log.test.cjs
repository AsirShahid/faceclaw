// CrossPlay: the device log (app/crossplay/device-log.ts): what a line looks
// like, when a BATTERY line is due and what it says, what is kept on the
// phone and what is sent, and that keeping the log sends the glasses nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function load(file) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports, console, require(name) { assert.fail(`Unexpected import ${name} in ${file}`); } });
  return exports;
}

const log = load('app/crossplay/device-log.ts');
const at = (h, m, s = 0) => new Date(2027, 0, 9, h, m, s);
const NOW = 1_800_000_000_000;

function memory(text = '', state = null) {
  const store = {
    text, state, appends: 0,
    read: () => store.text,
    append: (more) => { store.text += more; store.appends++; },
    replace: (all) => { store.text = all; },
    readState: () => store.state,
    writeState: (record) => { store.state = record; },
  };
  return store;
}

const line = (n, width = 61) => log.logLine(at(9, 0, n % 60), `${String(n).padStart(5, '0')} ${'x'.repeat(width)}`);

function filled(lines, store = memory()) {
  const device = new log.DeviceLog(store, NOW);
  for (let n = 0; n < lines; n++) device.add(line(n));
  return { device, store };
}

test('a line has the shape the reports on the server read', () => {
  assert.equal(log.logLine(at(8, 5, 7), 'SCREEN on'), '01/09/27-08:05:07 INFO  CrossPlay SCREEN on');
  assert.match(log.logLine(at(21, 0), 'BATTERY 87% discharging (level)'),
    /^(\d\d)\/(\d\d)\/(\d\d)-(\d\d):(\d\d):(\d\d) INFO  (\w+) BATTERY (\d+)% (charging|discharging) \(([^;)]*)/);
  assert.equal(log.logLine(at(1, 2), '  two\nlines\tand   gaps '), '01/09/27-01:02:00 INFO  CrossPlay two lines and gaps');
  assert.equal(log.logLine(at(1, 2), 'x'.repeat(2000)).length, '01/09/27-01:02:00 INFO  CrossPlay '.length + log.MAX_LINE_CHARS);
});

test('a line that repeats is counted, not written again', () => {
  const repeats = new log.Repeats();
  assert.deepEqual([...repeats.next('connect failed')], ['connect failed']);
  assert.deepEqual([...repeats.next('connect failed')], []);
  assert.deepEqual([...repeats.next('connect failed')], []);
  assert.deepEqual([...repeats.next('connected')], ['(the line before came 2 more times)', 'connected']);
  assert.deepEqual([...repeats.next('connected')], []);
  assert.deepEqual([...repeats.next('SCREEN on')], ['(the line before came 1 more time)', 'SCREEN on']);
});

test('the display and the wear state only count while the glasses are connected', () => {
  const meter = new log.UseMeter(0);
  meter.set('screen', true, 0);
  meter.set('worn', true, 0);
  // Not connected for the first minute: nothing is known, so nothing is counted.
  meter.set('link', true, 60_000);
  meter.set('screen', false, 90_000);
  meter.set('screen', true, 100_000);
  meter.set('link', false, 160_000);
  assert.deepEqual({ ...meter.take(200_000) }, { wall: 200, link: 100, screen: 90, worn: 100, wakes: 2 });
});

test('a reading starts the count again, and what is on stays on', () => {
  const meter = new log.UseMeter(0);
  meter.set('link', true, 0);
  meter.set('screen', true, 0);
  assert.deepEqual({ ...meter.take(60_000) }, { wall: 60, link: 60, screen: 60, worn: 0, wakes: 1 });
  meter.set('screen', false, 70_000);
  assert.deepEqual({ ...meter.take(120_000) }, { wall: 60, link: 60, screen: 10, worn: 0, wakes: 0 });
});

test('the display coming on is counted once, however often it is reported', () => {
  const meter = new log.UseMeter(0);
  meter.set('link', true, 0);
  meter.set('screen', true, 1_000);
  meter.set('screen', true, 2_000);
  meter.set('screen', false, 3_000);
  meter.set('screen', true, 4_000);
  assert.equal(meter.take(5_000).wakes, 2);
});

const levels = (glasses, charging = false, more = {}) => ({ glasses, charging, ring: null, case: null, watch: null, ...more });

test('a BATTERY line is written at the first reading and when the level moves, and says what the glasses did in between', () => {
  const meter = new log.UseMeter(0);
  const battery = new log.BatteryLines(meter);
  assert.equal(battery.line(levels(88), 0), 'BATTERY 88% discharging (first reading)');
  meter.set('link', true, 0);
  meter.set('worn', true, 0);
  meter.set('screen', true, 0);
  meter.set('screen', false, 312_000);
  // The same level again is not news.
  assert.equal(battery.line(levels(88), 600_000), null);
  assert.equal(battery.line(levels(87, false, { ring: 64, case: 100 }), 1_260_000),
    'BATTERY 87% discharging (level; ring 64%; case 100%) [use prev=88 wall=1260 link=1260 screen=312 worn=1260 wakes=1]');
  assert.equal(battery.line(levels(87, true), 1_300_000),
    'BATTERY 87% charging (on charge) [use prev=87 wall=40 link=40 screen=0 worn=40 wakes=0]');
  assert.equal(battery.line(levels(90, true), 1_900_000),
    'BATTERY 90% charging (level) [use prev=87 wall=600 link=600 screen=0 worn=600 wakes=0]');
  assert.equal(battery.line(levels(90, false), 2_000_000),
    'BATTERY 90% discharging (off charge) [use prev=90 wall=100 link=100 screen=0 worn=100 wakes=0]');
});

test('a reason of the caller writes a BATTERY line even when the level has not moved', () => {
  const battery = new log.BatteryLines(new log.UseMeter(0));
  battery.line(levels(50), 0);
  assert.equal(battery.line(levels(50), 30_000, 'upload'),
    'BATTERY 50% discharging (upload) [use prev=50 wall=30 link=0 screen=0 worn=0 wakes=0]');
});

test('no BATTERY line is written while the level of the glasses is not known, and nothing is used up', () => {
  const meter = new log.UseMeter(0);
  const battery = new log.BatteryLines(meter);
  assert.equal(battery.line(levels(null, null, { ring: 80 }), 5_000), null);
  assert.equal(battery.line(levels(Number.NaN), 5_000, 'upload'), null);
  assert.equal(battery.line(levels(40, null), 9_000), 'BATTERY 40% discharging (first reading)');
  assert.equal(meter.take(10_000).wall, 1);
});

test('lines are written to the file a batch at a time, and at once when asked', () => {
  const store = memory();
  const device = new log.DeviceLog(store, NOW);
  for (let n = 0; n < log.FLUSH_LINES - 1; n++) device.add(line(n));
  assert.equal(store.appends, 0);
  assert.equal(store.text, '');
  assert.equal(device.kept(), (log.FLUSH_LINES - 1) * 102);
  device.add(line(99));
  assert.equal(store.appends, 1);
  assert.equal(store.text.split('\n').length - 1, log.FLUSH_LINES);
  device.add(line(100));
  device.flush();
  assert.equal(store.appends, 2);
  device.flush();
  assert.equal(store.appends, 2);
});

test('a piece to send is whole lines, and the next one starts where the last ended', () => {
  const { device } = filled(10);
  const first = device.next(102 * 3 + 50);
  assert.equal(first.from, 0);
  assert.equal(first.text.length, 102 * 3);
  assert.ok(first.text.endsWith('\n'));
  assert.equal(device.unsent(), 102 * 10);
  device.accepted(first);
  // Accepting it twice moves nothing.
  device.accepted(first);
  const second = device.next(102 * 3 + 50);
  assert.equal(second.from, 102 * 3);
  assert.equal(second.gen, first.gen);
  assert.equal(device.unsent(), 102 * 7);
  device.accepted({ ...second, gen: second.gen + 9 });
  assert.equal(device.unsent(), 102 * 7);
});

test('what was sent is remembered across a restart, and each start is counted', () => {
  const { device, store } = filled(10);
  device.accepted(device.next(102 * 4));
  const again = new log.DeviceLog(store, NOW + 86_400_000);
  assert.equal(again.boot, device.boot + 1);
  assert.equal(again.unsent(), 102 * 6);
  assert.equal(again.next().from, 102 * 4);
  assert.equal(again.next().gen, device.next().gen);
});

test('a record that cannot be read leaves every line on the phone unsent', () => {
  const store = memory(`${line(1)}\n${line(2)}\n`, '{not json');
  const device = new log.DeviceLog(store, NOW);
  assert.equal(device.boot, 1);
  assert.equal(device.unsent(), 204);
  assert.equal(device.next().from, 0);
});

test('a log past its limit loses its older half, in a new generation the server will not take for a repeat', () => {
  const store = memory();
  const device = new log.DeviceLog(store, NOW, 102 * 100);
  for (let n = 0; n < 80; n++) device.add(line(n));
  device.flush();
  const sent = device.next(102 * 60);
  device.accepted(sent);
  for (let n = 80; n < 120; n++) device.add(line(n));
  device.flush();
  // 120 lines passed the limit of 100: the newest 50 or so are kept.
  const kept = store.text.split('\n').filter(Boolean);
  assert.ok(kept.length <= 51 && kept.length >= 49, `${kept.length} lines kept`);
  assert.equal(kept[kept.length - 1], line(119));
  const next = device.next();
  assert.ok(next.gen > sent.gen);
  // Lines 0 to 59 had gone. Everything kept is newer than that, so all of it is unsent and none of it is skipped.
  assert.equal(next.from, 0);
  assert.equal(next.text.split('\n')[0], kept[0]);
  assert.equal(device.unsent(), store.text.length);
});

test('the newest lines can be read back without the date and the marker', () => {
  const store = memory();
  const device = new log.DeviceLog(store, NOW);
  device.add(log.logLine(at(8, 5, 7), 'SCREEN on'));
  device.add(log.logLine(at(8, 5, 9), 'LINK down'));
  device.add(log.logLine(at(8, 6, 0), 'BATTERY 87% discharging (level)'));
  assert.deepEqual([...device.tail(2)], ['08:05:09 LINK down', '08:06:00 BATTERY 87% discharging (level)']);
  assert.deepEqual([...device.tail(0)], []);
});

test('the log is sent by itself only when something is unsent and the last try was long enough ago', () => {
  assert.equal(log.uploadDue(log.UPLOAD_GAP_MS, 0, 10), true);
  assert.equal(log.uploadDue(log.UPLOAD_GAP_MS - 1, 0, 10), false);
  assert.equal(log.uploadDue(log.UPLOAD_GAP_MS * 5, 0, 0), false);
});

test('the name and password header is HTTP Basic, in UTF-8', () => {
  for (const [user, password] of [['asir', 'secret'], ['a', ''], ['ab', 'c'], ['user', 'pässwörd é 漢字 🙂']]) {
    assert.equal(log.basicAuth(user, password), `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`);
  }
});

test('the log address has to be https, with its path, and without a name or password in it', () => {
  assert.equal(log.addressError(''), null);
  assert.equal(log.addressError('https://crosspoint.example.com/inbox/log'), null);
  for (const bad of ['http://crosspoint.example.com/inbox/log', 'crosspoint.example.com/inbox/log', 'https://crosspoint.example.com',
    'https://crosspoint.example.com/', 'https://me:pw@crosspoint.example.com/inbox/log', 'https://crosspoint.example.com/inbox log']) {
    assert.match(log.addressError(bad) ?? '', /https:\/\/ address with its path/, bad);
  }
});

/** A stand-in for reader-inbox's PUT /inbox/log, with its rule for telling a repeat. */
function server(login) {
  const inbox = { stored: [], calls: [], cursor: null, fail: null };
  inbox.put = async (url, headers, body) => {
    const data = JSON.parse(body);
    inbox.calls.push({ url, headers, data, bytes: Buffer.byteLength(body) });
    const failing = inbox.fail;
    inbox.fail = null;
    if (failing === 'network') throw new Error('offline');
    if (failing === 'html') return { status: 200, text: '<html>a login page</html>' };
    if (typeof failing === 'number') return { status: failing, text: 'no\n' };
    if (login && headers.Authorization !== log.basicAuth(login.user, login.password)) return { status: 401, text: 'unauthorized\n' };
    if (inbox.cursor && inbox.cursor.gen === data.gen && data.from <= inbox.cursor.from) return { status: 200, text: JSON.stringify({ ok: true, dup: true }) };
    inbox.stored.push(data.log);
    inbox.cursor = { gen: data.gen, from: data.from };
    return { status: 200, text: JSON.stringify({ ok: true, dup: false }) };
  };
  inbox.text = () => inbox.stored.join('');
  return inbox;
}

const about = { version: '9.9.9-crossplay', upMs: () => 4321.6, nowMs: () => NOW + 900_000 };
const target = { address: 'https://crosspoint.example.com/inbox/log', user: 'asir', password: 'secret' };

test('the whole log reaches the server in pieces, in order, in the shape its PUT /inbox/log reads', async () => {
  const inbox = server({ user: 'asir', password: 'secret' });
  const { device, store } = filled(700);
  const result = await log.sendDeviceLog(inbox.put, target, device, about);
  assert.deepEqual({ ...result }, { ok: true, message: `Sent ${102 * 700} characters.`, chars: 102 * 700 });
  assert.equal(inbox.text(), store.text);
  assert.ok(inbox.calls.length > 2);
  assert.equal(device.unsent(), 0);
  const first = inbox.calls[0];
  assert.equal(first.url, target.address);
  assert.equal(first.headers['Content-Type'], 'application/json');
  assert.deepEqual(Object.keys(first.data).sort(), ['boot', 'dev', 'from', 'fw', 'gen', 'log', 'up_ms']);
  assert.equal(first.data.dev, 'faceclaw-g2');
  assert.equal(first.data.fw, '9.9.9-crossplay');
  assert.equal(first.data.boot, 1);
  assert.equal(first.data.from, 0);
  assert.equal(first.data.up_ms, 4322);
  // The server refuses a body of 96 KiB or more.
  for (const call of inbox.calls) assert.ok(call.bytes < 96 * 1024, `${call.bytes} bytes`);
});

test('a second send carries only what is new', async () => {
  const inbox = server();
  const { device } = filled(5);
  await log.sendDeviceLog(inbox.put, target, device, about);
  assert.deepEqual({ ...(await log.sendDeviceLog(inbox.put, target, device, about)) }, { ok: true, message: 'Nothing new to send.', chars: 0 });
  assert.equal(inbox.calls.length, 1);
  device.add(log.logLine(at(11, 0), 'later'));
  await log.sendDeviceLog(inbox.put, target, device, about);
  assert.equal(inbox.calls.length, 2);
  assert.equal(inbox.stored[1], '01/09/27-11:00:00 INFO  CrossPlay later\n');
});

test('no name and no password sends no Authorization header', async () => {
  const inbox = server();
  await log.sendDeviceLog(inbox.put, { ...target, user: '', password: '' }, filled(1).device, about);
  assert.equal('Authorization' in inbox.calls[0].headers, false);
});

test('a refused name or password, a server that is down or refuses, and an address that is not a log server each say so and leave the log waiting', async () => {
  const refused = server({ user: 'asir', password: 'other' });
  const { device } = filled(3);
  assert.deepEqual({ ...(await log.sendDeviceLog(refused.put, target, device, about)) },
    { ok: false, message: 'The log server refused the name or password.', chars: 0 });
  assert.equal(device.unsent(), 306);
  for (const [failure, message] of [['network', 'The log server could not be reached.'], [500, 'The log server answered 500.'],
    ['html', 'That address answered, but not as a log server does.']]) {
    const inbox = server();
    inbox.fail = failure;
    const waiting = filled(3);
    assert.deepEqual({ ...(await log.sendDeviceLog(inbox.put, target, waiting.device, about)) }, { ok: false, message, chars: 0 });
    assert.equal(waiting.device.unsent(), 306);
    assert.equal((await log.sendDeviceLog(inbox.put, target, waiting.device, about)).ok, true);
    assert.equal(inbox.text(), waiting.store.text);
  }
});

test('when the server says it has a piece already, the piece is sent again in a new generation, so no line can go missing', async () => {
  const inbox = server();
  const { device } = filled(4);
  await log.sendDeviceLog(inbox.put, target, device, about);
  const gen = inbox.calls[0].data.gen;
  device.add(log.logLine(at(12, 0), 'the line the server never stored'));
  // The server's record is ahead of what it stored.
  inbox.cursor = { gen, from: 10_000 };
  const result = await log.sendDeviceLog(inbox.put, target, device, about);
  assert.equal(result.ok, true);
  assert.match(inbox.text(), /the line the server never stored/);
  assert.ok(inbox.calls[inbox.calls.length - 1].data.gen > gen);
  assert.equal(device.unsent(), 0);
});

test('keeping the log sends the glasses nothing and runs no timer', () => {
  for (const file of ['app/crossplay/device-log.ts', 'app/crossplay/device-log-runtime.ts']) {
    const source = read(file);
    const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.doesNotMatch(code, /setInterval|setTimeout/, `${file} starts a timer`);
    assert.doesNotMatch(code, /communicator|transport|sendCommand|writeCharacteristic|requestBattery|queryBattery/i, `${file} talks to the glasses`);
  }
  // The pure half has no imports at all, so it cannot reach the glasses or the network.
  assert.doesNotMatch(read('app/crossplay/device-log.ts'), /^\s*import\s/m);
});

test('the controller feeds the log from what it already traces, and the Developer app lists it', () => {
  const controller = read('app/g2/dashboard-controller.ts');
  assert.match(controller, /private appendLog\(line: string\): void \{[\s\S]{0,300}?noteDeviceLog\(line\);/);
  assert.match(controller, /private handleScreenStateChanged\(on: boolean\): void \{\s*deviceLogScreen\(on\);/);
  assert.match(read('app/apps/developer/developer-app.ts'), /deviceLogMenuItem\(MENU_LAYOUT\)/);
});

test('nothing is sent until an address is set, and sending by itself is off until switched on', () => {
  const menu = read('app/crossplay/device-log-menu.ts');
  assert.match(menu, /deviceLogUploadSetting = new ConfigSettingBoolean\(\{[^}]*defaultValue: false/);
  assert.match(menu, /deviceLogAddressSetting = new ConfigSettingString\(\{[^}]*defaultValue: ""/);
  const runtime = read('app/crossplay/device-log-runtime.ts');
  assert.match(runtime, /getBooleanSetting\(DEVICE_LOG_KEYS\.upload, false\) && !sending && uploadDue\(/);
  assert.match(runtime, /if \(!address\) return fail\("Set the log address first\."\);/);
});
