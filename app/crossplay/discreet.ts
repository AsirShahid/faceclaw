/**
 * CrossPlay: discreet mode. One switch for the times the display should draw
 * as little attention as it can. While it is on the display is kept dim, turns
 * off sooner, and does not light up unasked (for a new notification or a
 * tilt of the head).
 *
 * Why these. Some of the display's light leaves the front of the lens. Even
 * says how visible that is to others depends on the lighting, the viewing
 * angle and the brightness setting. No colour is less visible than another:
 * the display is green only. What can be changed is how much light there is,
 * which is how bright the display is and for how long it is lit. Nothing here
 * has been measured on a G2.
 *
 * The mode changes none of the wearer's own settings. Its limits are applied
 * where the app reads those settings, so turning it off puts everything back.
 *
 * This file is the rules and imports nothing, so a test can load it by
 * itself. discreet-runtime.ts reads the settings and discreet-menu.ts is the
 * menu.
 */

/** Settings-store keys. */
export const DISCREET_KEYS = {
  on: "crossplay.discreet.on",
  brightness: "crossplay.discreet.brightness",
  timeout: "crossplay.discreet.timeout",
  popups: "crossplay.discreet.popups",
  headTilt: "crossplay.discreet.headTilt",
} as const;

/** The brightest the display may get while the mode is on, in the glasses' 2 to 100. */
export const DISCREET_BRIGHTNESS_VALUES = ["2", "5", "10", "20", "30"] as const;
export type DiscreetBrightness = (typeof DISCREET_BRIGHTNESS_VALUES)[number];
export const DISCREET_BRIGHTNESS_DEFAULT: DiscreetBrightness = "10";

/** How long after the last input the display turns off while the mode is on. */
export const DISCREET_TIMEOUT_VALUES = ["5s", "10s", "15s", "30s"] as const;
export type DiscreetTimeout = (typeof DISCREET_TIMEOUT_VALUES)[number];
/** Upstream's own shortest Screen timeout. */
export const DISCREET_TIMEOUT_DEFAULT: DiscreetTimeout = "15s";

/** The mode as it is set. */
export type Discreet = {
  on: boolean;
  /** The brightest the display may get. */
  brightness: number;
  /** The longest the display stays on after the last input. */
  timeoutMs: number;
  /** New notifications may still light the display. */
  popups: boolean;
  /** A tilt of the head may still wake the display. */
  headTilt: boolean;
};

/** What is stored as the limit on brightness, as a number; anything else reads as the default. */
export function discreetBrightnessLimit(stored: string | null | undefined): number {
  const value = DISCREET_BRIGHTNESS_VALUES.includes(stored as DiscreetBrightness) ? stored : DISCREET_BRIGHTNESS_DEFAULT;
  return Number(value);
}

/** What is stored as the limit on the screen timeout, in ms; anything else reads as the default. */
export function discreetTimeoutLimitMs(stored: string | null | undefined): number {
  const value = DISCREET_TIMEOUT_VALUES.includes(stored as DiscreetTimeout) ? stored : DISCREET_TIMEOUT_DEFAULT;
  return Number.parseInt(value as string, 10) * 1000;
}

/** The part of the brightness preferences the limit touches (dashboard-settings.ts getBrightnessPreferences). */
export type BrightnessLike = { level: number; minimum: number; maximum: number };

/**
 * The brightness to send the glasses. A fixed level is held to the limit;
 * Auto keeps following the light, inside a range that ends at the limit. A
 * level or a range already below the limit is left as it is: the mode never
 * makes the display brighter.
 */
export function limitBrightness<T extends BrightnessLike>(preferences: T, discreet: Discreet): T {
  if (!discreet.on) return preferences;
  const limit = discreet.brightness;
  return {
    ...preferences,
    level: Math.min(preferences.level, limit),
    minimum: Math.min(preferences.minimum, limit),
    maximum: Math.min(preferences.maximum, limit),
  };
}

/**
 * How long the display stays on after the last input; null is never. The
 * wearer's own timeout stands when it is the shorter one, and so does the
 * lock screen's.
 */
export function limitScreenTimeoutMs(timeoutMs: number | null, discreet: Discreet): number | null {
  if (!discreet.on) return timeoutMs;
  return timeoutMs === null ? discreet.timeoutMs : Math.min(timeoutMs, discreet.timeoutMs);
}

/**
 * A new notification is kept off the display while the mode is on and
 * `popups` is off. That rule is two lines in dashboard-settings.ts
 * shouldPopUpNewNotification, which every popup already goes through, with
 * the two keys above written out: that file takes no new import.
 */

/** True when a tilt of the head does not wake the display. */
export function ignoresHeadTilt(discreet: Discreet): boolean {
  return discreet.on && !discreet.headTilt;
}

/** The mode in a line of the device log, so a battery report can tell the hours it was on. */
export function discreetLine(discreet: Discreet): string {
  if (!discreet.on) return "off";
  return (
    `on brightness<=${discreet.brightness} timeout<=${Math.round(discreet.timeoutMs / 1000)}s` +
    ` popups=${discreet.popups ? "on" : "off"} head-tilt=${discreet.headTilt ? "on" : "off"}`
  );
}

/**
 * Says when the mode has changed since it was last looked at, for the device
 * log. Off at the start is not news; anything after that is.
 */
export class DiscreetNews {
  private last: string | null = null;

  /** The line to write, or null when nothing changed. */
  next(discreet: Discreet): string | null {
    const line = discreetLine(discreet);
    if (line === this.last) return null;
    const first = this.last === null;
    this.last = line;
    return first && !discreet.on ? null : `DISCREET ${line}`;
  }
}
