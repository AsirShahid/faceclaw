const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {
  KeyTranslator, translateUsage, parseKeyboardLayout,
  KEYBOARD_LAYOUTS, DEFAULT_KEYBOARD_LAYOUT, KEYBOARD_LAYOUT_KEY,
} = require('../.test-build/app/g2/keyboard/keys.js')
const { encodeTerminalKey } = require('../.test-build/app/apps/terminal/terminal-keys.js')

const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')

const K = 7
const SEMICOLON = 51, SHIFT = 225, CTRL = 224
const down = usage => ({ page: K, usage, down: true })
const up = usage => ({ page: K, usage, down: false })
/** The HID usage of the key that has this character on a US keyboard. */
const usageAt = ch => ch === ';' ? SEMICOLON : 4 + ch.charCodeAt(0) - 97
const codeAt = ch => ch === ';' ? 'Semicolon' : `Key${ch.toUpperCase()}`

// The three letter rows as printed on a US keyboard, and what Colemak has in the same places.
const QWERTY_ROWS = ['qwertyuiop', 'asdfghjkl;', 'zxcvbnm']
const COLEMAK_ROWS = ['qwfpgjluy;', 'arstdhneio', 'zxcvbkm']
const POSITIONS = QWERTY_ROWS.flatMap((row, r) => [...row].map((qwerty, i) => ({ qwerty, colemak: COLEMAK_ROWS[r][i] })))

function translator(layout) {
  const events = []
  const t = new KeyTranslator({
    emit: e => events.push(e),
    now: () => 1000,
    setTimer: () => 1,
    clearTimer: () => {},
    layout,
  })
  return { t, events }
}
const typed = events => events.filter(e => e.phase === 'down').map(e => e.text ?? `<${e.key}>`).join('')

test('layouts: US is the default, and the stored value falls back to it', () => {
  assert.deepEqual([...KEYBOARD_LAYOUTS], ['us', 'colemak'])
  assert.equal(DEFAULT_KEYBOARD_LAYOUT, 'us')
  assert.equal(KEYBOARD_LAYOUT_KEY, 'keyboard.layout')
  assert.equal(parseKeyboardLayout('colemak'), 'colemak')
  assert.equal(parseKeyboardLayout('us'), 'us')
  for (const stored of [null, undefined, '', 'dvorak', 'Colemak']) assert.equal(parseKeyboardLayout(stored), 'us')
})

test('US layout: every key translates as it did before layouts existed', () => {
  for (let usage = 0; usage <= 231; usage++) {
    for (const shift of [false, true]) {
      for (const caps of [false, true]) {
        assert.deepEqual(translateUsage(K, usage, shift, caps, 'us'), translateUsage(K, usage, shift, caps))
      }
    }
  }
  for (const { qwerty } of POSITIONS) {
    assert.deepEqual(translateUsage(K, usageAt(qwerty), false, false), { key: qwerty, code: codeAt(qwerty), text: qwerty })
  }
})

test('Colemak: each letter position types the Colemak letter and keeps its physical code', () => {
  for (const { qwerty, colemak } of POSITIONS) {
    assert.deepEqual(
      translateUsage(K, usageAt(qwerty), false, false, 'colemak'),
      { key: colemak, code: codeAt(qwerty), text: colemak },
      `the ${qwerty} key`,
    )
  }
  // Colemak moves 17 keys (16 letters and the semicolon), and the 27 keys are a permutation of each other.
  assert.equal(POSITIONS.filter(p => p.qwerty !== p.colemak).length, 17)
  assert.deepEqual(POSITIONS.map(p => p.colemak).sort(), POSITIONS.map(p => p.qwerty).sort())
})

test('Colemak: Shift and Caps Lock act on the letter the key types, not the one printed on it', () => {
  const k = (ch, shift, caps) => translateUsage(K, usageAt(ch), shift, caps, 'colemak').key
  // The S key types "r".
  assert.equal(k('s', true, false), 'R')
  assert.equal(k('s', false, true), 'R')
  assert.equal(k('s', true, true), 'r')
  // The P key types ";": punctuation, so Caps Lock leaves it alone.
  assert.equal(k('p', false, false), ';')
  assert.equal(k('p', true, false), ':')
  assert.equal(k('p', false, true), ';')
  assert.equal(k('p', true, true), ':')
  // The ";" key types "o": a letter, so Caps Lock applies.
  assert.equal(k(';', true, false), 'O')
  assert.equal(k(';', false, true), 'O')
  assert.equal(k(';', true, true), 'o')
})

test('Colemak: digits, other punctuation and named keys are the same as US', () => {
  const letters = new Set(POSITIONS.map(p => usageAt(p.qwerty)))
  for (let usage = 0; usage <= 231; usage++) {
    if (letters.has(usage)) continue
    for (const shift of [false, true]) {
      assert.deepEqual(translateUsage(K, usage, shift, false, 'colemak'), translateUsage(K, usage, shift, false, 'us'), `usage ${usage}`)
    }
  }
  // Consumer keys and mouse buttons are not on the keyboard page at all.
  assert.deepEqual(translateUsage(12, 0xe9, false, false, 'colemak'), translateUsage(12, 0xe9, false, false, 'us'))
  assert.deepEqual(translateUsage(9, 1, false, false, 'colemak'), translateUsage(9, 1, false, false, 'us'))
})

test('KeyTranslator: types Colemak when the layout says so, US when no layout is given', () => {
  const hello = ['h', 'k', 'u', 'u', ';'].map(usageAt) // the keys that spell "hello" in Colemak
  const colemak = translator(() => 'colemak')
  for (const usage of hello) colemak.t.handle([down(usage), up(usage)])
  assert.equal(typed(colemak.events), 'hello')
  assert.deepEqual(colemak.events.filter(e => e.phase === 'down').map(e => e.code), ['KeyH', 'KeyK', 'KeyU', 'KeyU', 'Semicolon'])

  const us = translator(undefined)
  for (const usage of hello) us.t.handle([down(usage), up(usage)])
  assert.equal(typed(us.events), 'hkuu;')
})

test('KeyTranslator: a changed layout applies to the next key', () => {
  let layout = 'us'
  const { t, events } = translator(() => layout)
  const J = usageAt('j')
  t.handle([down(J), up(J)])
  layout = 'colemak'
  t.handle([down(J), up(J)])
  layout = 'us'
  t.handle([down(J), up(J)])
  assert.equal(typed(events), 'jnj')
})

test('KeyTranslator: Shift under Colemak, and a Ctrl chord reaches the terminal as the Colemak letter', () => {
  const { t, events } = translator(() => 'colemak')
  const D = usageAt('d') // types "s"
  t.handle([down(SHIFT), down(D), up(D), up(SHIFT)])
  assert.equal(events.find(e => e.code === 'KeyD' && e.phase === 'down').text, 'S')

  events.length = 0
  t.handle([down(CTRL), down(D), up(D), up(CTRL)])
  const chord = events.find(e => e.code === 'KeyD' && e.phase === 'down')
  assert.equal(chord.key, 's')
  assert.equal(chord.text, undefined)
  assert.equal(chord.modifiers.ctrl, true)
  assert.equal(encodeTerminalKey(chord, false), '\x13') // ^S, not ^D
})

test('the Bluetooth keyboard menu has a Layout row, and the keyboard service reads what it stores', () => {
  // Both files need NativeScript, so this reads their text.
  const ui = source('app/ui/keyboard-settings.ts')
  const start = ui.indexOf('export const keyboardLayoutSetting = new ConfigSettingEnum<KeyboardLayout>(')
  assert.notEqual(start, -1, 'keyboardLayoutSetting is declared in keyboard-settings.ts')
  const block = ui.slice(start, ui.indexOf('});', start))
  assert.match(block, /storageKey: KEYBOARD_LAYOUT_KEY,/)
  assert.match(block, /defaultValue: DEFAULT_KEYBOARD_LAYOUT,/)
  assert.match(block, /values: KEYBOARD_LAYOUTS,/)
  assert.match(ui, /rows\.push\(enumSettingMenuItem\(keyboardLayoutSetting\)\);/)
  const service = source('app/g2/keyboard/service.ts')
  assert.match(service, /layout: \(\) => parseKeyboardLayout\(getStringSetting\(KEYBOARD_LAYOUT_KEY, DEFAULT_KEYBOARD_LAYOUT\)\)/)
})
