const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')

/**
 * The real settings over an in-memory store, loaded the way
 * assistant-bridge.test.cjs loads them: dashboard-settings.ts needs
 * NativeScript, so everything it imports except the store is a stand-in.
 */
function realSettings() {
  const store = new Map()
  const sandbox = { exports: {}, global: { isIOS: false, isAndroid: true }, setTimeout: fn => fn(),
    require: id => id.includes('settings-store') ? { onSettingsStoreChanged() {},
      getStringSetting: (key, fallback) => store.get(key) ?? fallback, setStringSetting: (key, value) => store.set(key, value),
      getBooleanSetting: (key, fallback) => store.get(key) ?? fallback, setBooleanSetting: (key, value) => store.set(key, value) }
      : id.includes('whisper-server-stt') ? { normalizeWhisperServerUrl: value => value.trim() }
      : { Layer: class {}, ASSISTANT_MODEL_CHOICES: [] } }
  vm.runInNewContext(ts.transpileModule(source('app/ui/dashboard-settings.ts'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, sandbox)
  return { settings: sandbox.exports, store }
}

test('fork default: "Hey Even" does nothing until the user turns it on', () => {
  const { settings, store } = realSettings()
  const wake = settings.wakeWordActionSetting
  assert.equal(wake.get(), 'off', 'nothing stored')
  // The upstream behaviour is still one choice away, and a stored choice wins over the default.
  assert.ok([...wake.values].includes('voice-input'))
  store.set('voice.wakeWordAction', 'voice-input')
  assert.equal(wake.get(), 'voice-input')
  store.set('voice.wakeWordAction', 'not a choice')
  assert.equal(wake.get(), 'off', 'an unknown stored value reads as the default')
  // Voice input itself stays available: only the wakeword is off.
  assert.equal(settings.voiceControlEnabledSetting.get(), true)
})
