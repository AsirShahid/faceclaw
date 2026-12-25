/**
 * Settings > Display > Discreet mode and Discreet options: the switch and what
 * it does while it is on (discreet.ts says what the mode is and why).
 */

import { ConfigSettingBoolean, ConfigSettingEnum, enumSettingMenuItem, toggleSettingMenuItem } from "../ui/dashboard-settings";
import { openModalMenu, submenuItem, type MenuItem } from "../ui/menu";
import {
  DISCREET_BRIGHTNESS_DEFAULT,
  DISCREET_BRIGHTNESS_VALUES,
  DISCREET_KEYS,
  DISCREET_TIMEOUT_DEFAULT,
  DISCREET_TIMEOUT_VALUES,
  type DiscreetBrightness,
  type DiscreetTimeout,
} from "./discreet";

export const discreetSetting = new ConfigSettingBoolean({
  id: "crossplay-discreet",
  label: "Discreet mode",
  storageKey: DISCREET_KEYS.on,
  defaultValue: false,
  reportInAnalytics: false,
  description:
    "For when the display should draw as little attention as it can. While it is on the display stays dim, turns off sooner, " +
    "and does not light up for a new notification or a tilt of your head. Your own settings are kept and come back when it is off.",
});

export const discreetBrightnessSetting = new ConfigSettingEnum<DiscreetBrightness>({
  id: "crossplay-discreet-brightness",
  label: "Brightest allowed",
  storageKey: DISCREET_KEYS.brightness,
  defaultValue: DISCREET_BRIGHTNESS_DEFAULT,
  values: DISCREET_BRIGHTNESS_VALUES,
  reportInAnalytics: false,
  description:
    "The display gets no brighter than this while discreet mode is on, whether Brightness is Auto or a fixed level. " +
    "A lower level of your own is kept.",
});

export const discreetTimeoutSetting = new ConfigSettingEnum<DiscreetTimeout>({
  id: "crossplay-discreet-timeout",
  label: "Screen off after",
  storageKey: DISCREET_KEYS.timeout,
  defaultValue: DISCREET_TIMEOUT_DEFAULT,
  values: DISCREET_TIMEOUT_VALUES,
  reportInAnalytics: false,
  description:
    "The display turns off this long after the last input while discreet mode is on, unless Screen timeout is shorter.",
});

export const discreetPopupsSetting = new ConfigSettingBoolean({
  id: "crossplay-discreet-popups",
  label: "Notifications pop up",
  storageKey: DISCREET_KEYS.popups,
  defaultValue: false,
  reportInAnalytics: false,
  description:
    "Off: a new notification does not light the display while discreet mode is on. It is still in the status bar and the Notifications app.",
});

export const discreetHeadTiltSetting = new ConfigSettingBoolean({
  id: "crossplay-discreet-head-tilt",
  label: "Head tilt wakes",
  storageKey: DISCREET_KEYS.headTilt,
  defaultValue: false,
  reportInAnalytics: false,
  description:
    "Off: tilting your head up does not wake the display while discreet mode is on. A tap or a wake gesture still does.",
});

/** The two rows Settings > Display gets: the switch, and what it does while it is on. */
export function discreetMenuItems(): MenuItem[] {
  return [
    toggleSettingMenuItem(discreetSetting),
    submenuItem(
      "Discreet options",
      (ctx) => {
        openModalMenu(ctx, "Discreet options", [
          enumSettingMenuItem(discreetBrightnessSetting),
          enumSettingMenuItem(discreetTimeoutSetting),
          toggleSettingMenuItem(discreetPopupsSetting),
          toggleSettingMenuItem(discreetHeadTiltSetting),
        ]);
      },
      { description: "How dim, how soon the display turns off, and what may still light it while discreet mode is on." },
    ),
  ];
}
