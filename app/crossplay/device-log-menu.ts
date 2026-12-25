/**
 * The Developer app's "Device log" menu and the settings behind it
 * (device-log.ts says what the log is). The address, name and password are
 * the wearer's own server's: nothing is sent anywhere until they are set and
 * sending is switched on or "Send now" is chosen.
 */

import { ConfigSettingBoolean, ConfigSettingString, textSettingMenuItem, toggleSettingMenuItem } from "../ui/dashboard-settings";
import { MenuLayer, submenuItem, TextPageLayer, type MenuItem } from "../ui/menu";
import { addressError, DEVICE_LOG_KEYS } from "./device-log";
import { deviceLogStatus, deviceLogTail, sendDeviceLogNow } from "./device-log-runtime";

/** How many of the newest lines the page on the glasses asks for; it shows as many as fit. */
const TAIL_LINES = 12;

export const deviceLogUploadSetting = new ConfigSettingBoolean({
  id: "crossplay-device-log-upload",
  label: "Send by itself",
  storageKey: DEVICE_LOG_KEYS.upload,
  defaultValue: false,
  reportInAnalytics: false,
  description: "Send the device log to the address below when the display goes off, at most every 30 minutes. Off: it stays on the phone until you choose Send now.",
});

export const deviceLogAddressSetting = new ConfigSettingString({
  id: "crossplay-device-log-address",
  label: "Log address",
  storageKey: DEVICE_LOG_KEYS.address,
  defaultValue: "",
  editorTitle: "Device log address",
  glassesEditTitle: "Edit log address",
  normalize: (value) => (value ?? "").trim(),
  validate: addressError,
  formatValue: (value) => value || "(not set)",
  description: "Where the device log is sent, with its path, such as https://example.com/inbox/log. It has to be https.",
});

export const deviceLogUserSetting = new ConfigSettingString({
  id: "crossplay-device-log-user",
  label: "Log name",
  storageKey: DEVICE_LOG_KEYS.user,
  defaultValue: "",
  editorTitle: "Device log name",
  glassesEditTitle: "Edit log name",
  normalize: (value) => (value ?? "").trim(),
  formatValue: (value) => value || "(not set)",
  description: "The name the log server asks for.",
});

export const deviceLogPasswordSetting = new ConfigSettingString({
  id: "crossplay-device-log-password",
  label: "Log password",
  storageKey: DEVICE_LOG_KEYS.password,
  defaultValue: "",
  editorTitle: "Device log password",
  glassesEditTitle: "Edit log password",
  inputKind: "password",
  formatValue: (value) => (value ? "(set)" : "(not set)"),
  description: "The password the log server asks for. It is sent only to the log address.",
});

/** The Developer app's row that opens the device log's menu. */
export function deviceLogMenuItem(layout: ConstructorParameters<typeof MenuLayer>[2]): MenuItem {
  return submenuItem(
    "Device log",
    (ctx) => {
      ctx.stack.push(
        new MenuLayer(
          "Device log",
          [
            {
              label: "Show the last lines",
              description: "What the glasses and the app just did: connection, display, battery, and anything that failed.",
              onSelect: (pageCtx) => {
                pageCtx.stack.push(new TextPageLayer("Device log", deviceLogTail(TAIL_LINES)));
              },
            },
            {
              label: "Send now",
              description: "Send what the server does not have yet to the log address.",
              onSelect: async (pageCtx) => {
                const result = await sendDeviceLogNow();
                pageCtx.stack.push(new TextPageLayer("Device log", `${result.message}\n${deviceLogStatus()}`));
                pageCtx.actions.requestRender();
              },
            },
            toggleSettingMenuItem(deviceLogUploadSetting),
            textSettingMenuItem(deviceLogAddressSetting),
            textSettingMenuItem(deviceLogUserSetting),
            textSettingMenuItem(deviceLogPasswordSetting),
          ],
          layout,
        ),
      );
    },
    { description: "A record of what the glasses and the app did, with the battery level, for finding out why something went wrong." },
  );
}
