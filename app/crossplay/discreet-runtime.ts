/**
 * Discreet mode as it is set now (discreet.ts has the rules and says why).
 * The dashboard controller asks here at the three places it applies the mode:
 * the brightness it sends the glasses, the screen timeout, and a head tilt
 * that would wake the display. (The fourth, a new notification's popup, is
 * decided in dashboard-settings.ts shouldPopUpNewNotification, which every
 * popup already goes through.)
 *
 * Each of these is a read of cached settings and nothing else, so with the
 * mode off the cost is one lookup.
 */

import { getBooleanSetting, getStringSetting } from "../native/settings-store";
import { noteDeviceLog } from "./device-log-runtime";
import {
  DISCREET_BRIGHTNESS_DEFAULT,
  DISCREET_KEYS,
  DISCREET_TIMEOUT_DEFAULT,
  DiscreetNews,
  discreetBrightnessLimit,
  discreetTimeoutLimitMs,
  ignoresHeadTilt,
  limitBrightness,
  limitScreenTimeoutMs,
  type BrightnessLike,
  type Discreet,
} from "./discreet";

const OFF: Discreet = { on: false, brightness: 0, timeoutMs: 0, popups: true, headTilt: true };

function discreet(): Discreet {
  if (!getBooleanSetting(DISCREET_KEYS.on, false)) return OFF;
  return {
    on: true,
    brightness: discreetBrightnessLimit(getStringSetting(DISCREET_KEYS.brightness, DISCREET_BRIGHTNESS_DEFAULT)),
    timeoutMs: discreetTimeoutLimitMs(getStringSetting(DISCREET_KEYS.timeout, DISCREET_TIMEOUT_DEFAULT)),
    popups: getBooleanSetting(DISCREET_KEYS.popups, false),
    headTilt: getBooleanSetting(DISCREET_KEYS.headTilt, false),
  };
}

const news = new DiscreetNews();

/**
 * The brightness to send the glasses. The controller asks on every change of
 * any setting and on each connection, so this is also where a change of the
 * mode is written to the device log.
 */
export function discreetBrightness<T extends BrightnessLike>(preferences: T): T {
  const now = discreet();
  const line = news.next(now);
  if (line) noteDeviceLog(line);
  return limitBrightness(preferences, now);
}

/** How long the display stays on after the last input; null is never. */
export function discreetScreenTimeoutMs(timeoutMs: number | null): number | null {
  return limitScreenTimeoutMs(timeoutMs, discreet());
}

/** True when a tilt of the head is not to wake the display. */
export function discreetIgnoresHeadTilt(): boolean {
  return ignoresHeadTilt(discreet());
}
