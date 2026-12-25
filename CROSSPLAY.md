# CrossPlay: Asir's Faceclaw fork

A personal fork of [jimrandomh/faceclaw](https://github.com/jimrandomh/faceclaw) (GPLv3), the
unofficial phone app and interface for the Even Realities G2. It follows the same rules as the
KOReader CrossPlay fork for the PocketBook Verta: stay close to upstream, keep each change small,
batch fixes, build only on request.

Base: upstream `main` at `defc94be` (2026-12-13, three weeks after release 0.9.1).

Nothing here has run on real glasses yet. Every item below is checked by the node test suite and
the TypeScript compiler only.

## Branches

| Branch | What it is |
| --- | --- |
| `main` | Upstream `main`, untouched. Only ever fast-forwarded. |
| `crossplay-next` | Work branch. Fixes are batched here. No build, no tag. |
| `crossplay` | What the last release was built from. Moves only on a release. |

Release tags are `crossplay-v<upstream version>-<n>`, for example `crossplay-v0.9.1-1`.

## Where a change goes

1. A feature that needs nothing from Faceclaw's insides: an Even Hub app in its own repository,
   not this fork. It then also runs in the stock Even app and should carry over to later glasses.
2. A different default: change the value where it is, mark the line with a `CrossPlay:` comment,
   list it in the table below, and pin it with a test.
3. Fork-only code: a new file where possible, hooked in with as few lines as possible.
4. A fix or a general feature inside an upstream file: one small commit that could go upstream
   unchanged, with a test that upstream's file fails.

Upstream's tests load several UI files with their imports replaced by stand-ins
(`app/ui/dashboard-settings.ts`, `app/ui/dashboard/settings-menus.ts` and
`app/ui/keyboard-settings.ts` among them). A new import in such a file reads as undefined there,
or is refused, until the test's list of stand-ins is extended: a first attempt at this batch took
33 upstream tests down that way. Avoid new imports in the first two, and run the whole suite, not
only the new tests.

No pull request to upstream without Asir's go-ahead, and not before the change has run on real
glasses: it posts publicly as him.

## What differs from upstream

| Change | Where | Default | Test |
| --- | --- | --- | --- |
| "Hey Even" does nothing until it is turned on at Settings > Voice > Wakeword Action. Voice input starts from a gesture only. Upstream starts voice input on the wakeword. | one line in `app/ui/dashboard-settings.ts` | Ignore | `tests/crossplay-defaults.test.cjs` |
| Colemak for a Bluetooth keyboard paired with the glasses, at Settings > Keyboard > Bluetooth keyboard > Layout. Shift, Caps Lock, key repeat and Ctrl chords follow the Colemak letter. Keybindings stay on the physical keys, and Caps Lock is still Caps Lock. | `app/g2/keyboard/keys.ts`, `app/g2/keyboard/service.ts`, `app/ui/keyboard-settings.ts`, and three lines in upstream's `tests/keybinding-settings.test.cjs` | US (QWERTY) | `tests/keyboard-layout.test.cjs` |
| AI Chat's menu begins with "Ask again": the questions already asked, the open conversation's first, newest first, each once, up to eight. Choosing one sends it, so a ring or a watch can ask without a word being spoken. Upstream's menu begins with "New session", which is now second. | `app/apps/ai-chat/ai-chat-app.ts` | on; nothing to set | `tests/ai-chat-ask-again.test.cjs` |
| A device log kept on the phone, for finding out afterwards why something went wrong and where the battery went. See "Device log" below. | new `app/crossplay/device-log*.ts`, three lines in `app/g2/dashboard-controller.ts`, three in `app/apps/developer/developer-app.ts` | kept on the phone; sending off | `tests/device-log.test.cjs` |
| Discreet mode: one switch that keeps the display dim, turns it off sooner, and stops a new notification or a tilt of the head from lighting it. See "Discreet mode" below. | new `app/crossplay/discreet*.ts`; eight lines in `app/g2/dashboard-controller.ts`, three in `app/ui/dashboard-settings.ts`, three in `app/ui/dashboard/settings-menus.ts`, and one stand-in line in upstream's `tests/assistant-settings-visibility.test.cjs` | off | `tests/discreet.test.cjs` |

The wakeword entry changes what Faceclaw does when the glasses report the wakeword. Whether the
G2's own keyword spotter keeps running inside the glasses while the action is Ignore has not been
checked on hardware.

## Discreet mode

For the times the display should draw as little attention as it can: a lecture, a meeting,
someone sitting opposite.

Some of the display's light leaves the front of the lens. Even's support article on the green
glow says how visible it is to others depends on the lighting, the viewing angle and the
brightness setting. No colour is less visible than another: the display is green only. What can
be changed is how bright it is and for how long it is lit, and whether it lights up unasked.
Nothing here has been measured on a G2.

Settings > Display on the glasses:

| Row | Default | What it does |
| --- | --- | --- |
| Discreet mode | off | The switch. While it is on, the four rows of Discreet options apply. |
| Discreet options > Brightest allowed | 10 | The display gets no brighter than this (2, 5, 10, 20 or 30). A fixed Brightness is held to it. Auto keeps following the light, in a range that ends at it. A lower level of the wearer's own is kept: the mode never makes the display brighter. |
| Discreet options > Screen off after | 15s | The display turns off this long after the last input (5s, 10s, 15s or 30s), unless Screen timeout is shorter. "Never" becomes this. |
| Discreet options > Notifications pop up | off | Off: a new notification does not light the display. It is still in the status bar and the Notifications app. |
| Discreet options > Head tilt wakes | off | Off: a tilt of the head does not wake the display or show the Glanceboard. A tap or a wake gesture still does. |

How it is built:

- The mode writes none of the wearer's own settings. Its limits are applied where the app reads
  them (the brightness it sends the glasses, the screen timeout, `shouldPopUpNewNotification`,
  and the head-tilt wake in `handleInputEvent`), so switching it off puts everything back.
- With the mode off, each of those places costs one read of a cached setting.
- `dashboard-settings.ts` reads the mode's two keys by their names, because that file takes no
  new import. `tests/discreet.test.cjs` runs that function with the keys from
  `app/crossplay/discreet.ts`, so the two cannot drift apart unnoticed.
- A change of the mode is a `DISCREET` line in the device log, so the battery report can tell
  the hours it was on.

What it does not do: change how much of the display is lit (Settings > Customization > Status
bar visibility > In app switcher takes the clock and icons off the screen), stop an alarm, a
terminal bell or a thread that needs you from waking the display, or hide that these are smart
glasses (the lens's grating shows with the display off).

Not checked on glasses: any of it. In particular that dropping the head-tilt wake leaves the
display dark (read from the source: with the custom firmware the tilt reaches the phone as a
`display-wake` event and the phone decides), and which brightness is still readable.

## Device log

The same idea as the CrossPlay log on the Verta: a plain-text file, one line per event, with the
battery level in it, that a server can collect and report on.

What goes in:

- the dashboard controller's own trace (connecting, waking, Even Hub, and every failure it already
  described), which upstream only prints when a flag is set at build time;
- `LINK up` / `LINK down`, `WORN on` / `WORN off`, `SCREEN on` / `SCREEN off`;
- a `BATTERY` line at the first reading, whenever the glasses' level changes, when they go on or
  off the charger, when the link drops, and before the log is sent:

      01/12/27-09:21:00 INFO  CrossPlay BATTERY 87% discharging (level; ring 64%; case 100%) [use prev=88 wall=1260 link=1260 screen=312 worn=1260 wakes=9]

  `use` is what the glasses did since the line before, in seconds: time on the clock, connected,
  display on, worn, and how often the display came on. That is what tells an hour of reading from
  an hour in a pocket.

App and window names appear in it. Notification text and dictated words do not.

It costs the glasses nothing. Every line is made from something the app was already told, so the
log sends the glasses nothing, asks them nothing and runs no timer (a test checks the last two).
Lines are held in memory and written to the file 40 at a time and whenever the display goes off.
The file is cut back to its newer half when it passes 400,000 characters.

Developer > Device log on the glasses:

| Row | What it does |
| --- | --- |
| Show the last lines | The newest lines, as many as fit the page. |
| Send now | Sends what the server does not have yet. |
| Send by itself | Off by default. On: the log goes when the display turns off, at most every 30 minutes. |
| Log address, Log name, Log password | Where it goes. The address has to be https and include its path. |

The server is one of your own. It gets `PUT <address>` with HTTP Basic and a JSON body
`{"dev": "faceclaw-g2", "fw", "boot", "gen", "from", "up_ms", "log"}`, under 96 KiB, and answers
`{"ok": true, "dup": false}`. `gen` and `from` let it tell a piece it already has; when it says
it has one, the piece is sent once more in a new generation, so a line can arrive twice but
cannot go missing.

Not checked on glasses: how often the firmware reports the battery level, and so how fine the
BATTERY lines are.

## Tests

    npm ci --ignore-scripts
    npm test
    npx tsc --noEmit -p tsconfig.json
    ./lint.sh

`npm test` compiles the platform-free modules and runs every `tests/*.test.cjs` under node. The
second command type-checks the whole app, which the tests do not. Before a commit, also check
that the new test fails against upstream's version of the file it covers.

Not covered here: the NativeScript build, the Kotlin suite (`npm run test:kotlin`, needs the
Android SDK) and anything on glasses.

## Following upstream

    git fetch upstream
    git checkout main && git merge --ff-only upstream/main
    git checkout crossplay-next && git rebase main
    npm test

Upstream moves fast (one developer, several commits a day). Rebase before starting any new work.

## Builds

There is no CrossPlay build yet, and none is made until Asir asks for one. When he does, it runs
on GitHub Actions (a public repository's runs are free), never on a personal server: the build
needs the Android SDK 36, JDK 21, node and NativeScript (upstream README, "Compiling").

Upstream's release APK is signed with upstream's key, so a fork build installs as a different app
signature: export the settings first with `scripts/pull_config.sh` and import them with
`scripts/push_config.sh`.

Leave Settings > Privacy > Faceclaw statistics on None in a fork build: the statistics go to
upstream's server and a modified build would skew them.

## Queue

Unreleased work and ideas are tracked outside the repository, in
`documents/devices/even-g2/PENDING_RELEASE.md` on Asir's server.
