const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, deps, globals = {}) {
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports, console, setTimeout, clearTimeout, ...globals, require(name) {
    assert.ok(name in deps, `Unexpected import ${name} in ${file}`);
    return deps[name];
  } });
  return exports;
}

const user = (text) => ({ role: 'user', text });
const assistant = (text) => ({ role: 'assistant', text });
/** A conversation in use (`session`) or one restored from storage and not opened yet (`history`). */
const live = (id, transcript, turnActive = false) => ({ id, model: 'terra', reasoning: 'default', session: { transcript, isTurnActive: () => turnActive } });
const stored = (id, transcript) => ({ id, model: 'terra', reasoning: 'default', session: null, history: { messages: [], transcript } });

/** The AI Chat window over `records` (oldest first, the last one open), with its menu and what it sent. */
function chat(records, { speaking = false } = {}) {
  const sent = [];
  const pushed = [];
  const cleared = [];
  let windowOptions;
  const store = {
    current: () => records.at(-1), list: () => records, title: () => 'title', onChanged: () => () => {},
    create: () => true, select: () => true, configure: () => true, available: () => true,
  };
  const { askedBefore, createAiChatWindow } = load('app/apps/ai-chat/ai-chat-app.ts', {
    '../../graphics/image': { GrayImage: class {} },
    '../../graphics/ui-fonts': { getDefaultSmallFont: () => ({}) },
    '../../graphics/textwrap': { truncateText: (font, text) => text, wrapText: () => [] },
    '../../assistant/models': { ASSISTANT_MODEL_CHOICES: [], assistantModelLabel: (model) => model, resolveAssistantModel: () => null },
    '../../ui/dashboard-settings': { assistantBackendSetting: { get: () => 'direct' } },
    '../../ui/gestures': load('app/ui/gestures.ts', {}),
    '../../ui/window-menu': { WindowMenuLayer: class { constructor(title, items) { this.title = title; this.items = items; } } },
    '../../ui/shell/in-process-window': { createInProcessWindow(options) {
      windowOptions = options; return { requestRender() {} };
    } },
    '../../ui/shell/shell': { shell: {
      getAssistantConversations: () => store, sendToAssistant: (text, spoken) => sent.push([text, spoken]),
    } },
    './voice-draft': { VoiceDraft: class { active = speaking; text = ''; status = ''; cancel() {} } },
  });
  createAiChatWindow({ actions: {}, setSurfaceVisible() {}, onClosed() {} });
  const ctx = { stack: { push: (layer) => pushed.push(layer), clearToBase: () => cleared.push(true) } };
  const disabled = (item) => (typeof item.disabled === 'function' ? item.disabled() : Boolean(item.disabled));
  return { askedBefore, menu: () => windowOptions.menuItems(), ctx, disabled, sent, pushed, cleared };
}

test('the questions already asked come back newest first, each once', () => {
  const { askedBefore } = chat([live('a', [])]);
  const older = [user('What is due this week?'), assistant('Two things.'), user('when is ICM')];
  const newer = [user('When is  ICM'), assistant('At 9:30.'), user('   '), user('What is next?'), assistant('What is due this week?')];
  assert.deepEqual([...askedBefore([newer, older])], ['What is next?', 'When is ICM', 'What is due this week?']);
  assert.deepEqual([...askedBefore([])], []);
  assert.deepEqual([...askedBefore([[assistant('Hello.')]])], []);
});

test('the list of earlier questions stops at its limit', () => {
  const { askedBefore } = chat([live('a', [])]);
  const many = Array.from({ length: 20 }, (_, i) => user(`question ${i}`));
  assert.deepEqual([...askedBefore([many])], Array.from({ length: 8 }, (_, i) => `question ${19 - i}`));
  assert.deepEqual([...askedBefore([many, [user('older')]], 3)], ['question 19', 'question 18', 'question 17']);
});

test('the AI Chat menu begins with Ask again, which lists the open conversation first and the others from the newest', () => {
  const env = chat([
    stored('first', [user('What is due this week?'), assistant('Two things.')]),
    live('second', [user('Where is my next class?'), assistant('Room 2.')]),
    live('open', [user('What is next?'), assistant('ICM.'), user('When should I leave?')]),
  ]);
  const item = env.menu()[0];
  assert.equal(item.label, 'Ask again');
  assert.equal(env.disabled(item), false);
  item.onSelect(env.ctx);
  assert.equal(env.pushed.length, 1);
  assert.equal(env.pushed[0].title, 'Ask again');
  assert.deepEqual([...env.pushed[0].items].map((entry) => entry.label),
    ['When should I leave?', 'What is next?', 'Where is my next class?', 'What is due this week?']);
  // Nothing is sent by opening the list.
  assert.deepEqual(env.sent, []);
});

test('choosing a question closes the menu and sends it once, as text', () => {
  const env = chat([live('open', [user('What is next?'), assistant('ICM.'), user('When should I leave?')])]);
  env.menu()[0].onSelect(env.ctx);
  env.pushed[0].items[1].onSelect(env.ctx);
  assert.deepEqual(env.sent, [['What is next?', false]]);
  assert.equal(env.cleared.length, 1);
});

test('Ask again is unavailable with nothing asked yet, while speaking, and while an answer is on its way', () => {
  const fresh = chat([live('open', [])]);
  assert.equal(fresh.menu()[0].label, 'Ask again');
  assert.equal(fresh.disabled(fresh.menu()[0]), true);
  const asked = [user('What is next?'), assistant('ICM.')];
  const speaking = chat([live('open', asked)], { speaking: true });
  assert.equal(speaking.disabled(speaking.menu()[0]), true);
  const answering = chat([live('open', asked, true)]);
  assert.equal(answering.disabled(answering.menu()[0]), true);
  const idle = chat([live('open', asked)]);
  assert.equal(idle.disabled(idle.menu()[0]), false);
});

test('the rest of the menu follows in its old order', () => {
  const env = chat([live('open', [user('What is next?')])]);
  assert.deepEqual([...env.menu()].map((item) => item.label.replace(/:.*/, '')), ['Ask again', 'New session', 'Switch session', 'Model', 'Reasoning']);
});
