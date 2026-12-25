/**
 * The device log's phone half: the file it is kept in, what feeds it, and
 * sending it. The rules are in device-log.ts, which says why keeping the log
 * costs the glasses no power.
 *
 * Fed from three places, none of which asks the glasses for anything:
 *   - the dashboard controller's own trace (connection, wake, EvenHub and
 *     every failure it already described), through noteDeviceLog();
 *   - the glasses' presence (connected, worn) and the battery levels in the
 *     top bar, by listening to what the app already keeps;
 *   - the display going on and off, through deviceLogScreen().
 *
 * The log is sent when the display goes off and it has not been tried for
 * half an hour: the phone is awake then anyway, and no timer is involved.
 */

import { File, knownFolders, path as fsPath } from "@nativescript/core";
import { getGlassesPresence, onGlassesPresenceChanged, type GlassesPresence } from "../g2/glasses-presence";
import { getBooleanSetting, getStringSetting } from "../native/settings-store";
import { shell } from "../ui/shell/shell";
import { fetchTextWithUserAgent } from "../util/http";
import { FACECLAW_VERSION } from "../version";
import {
  addressError,
  BatteryLines,
  DEVICE_LOG_KEYS,
  DeviceLog,
  logLine,
  Repeats,
  sendDeviceLog,
  uploadDue,
  UseMeter,
  type LogStore,
  type Put,
  type SendResult,
} from "./device-log";

const LOG_FILE = "crossplay-device.log";
const STATE_FILE = "crossplay-device-log.json";
const UPLOAD_TIMEOUT_MS = 20_000;

interface Running {
  log: DeviceLog;
  repeats: Repeats;
  meter: UseMeter;
  battery: BatteryLines;
  presence: GlassesPresence;
}

const startedAt = Date.now();
let running: Running | null = null;
let broken = false;
let sending = false;
let lastTryMs = 0;
let lastResult = "";

function fileStore(): LogStore {
  const base = global.isIOS ? knownFolders.ios.library().path : knownFolders.documents().path;
  const logPath = fsPath.join(base, LOG_FILE);
  const statePath = fsPath.join(base, STATE_FILE);
  const read = (filePath: string) => (File.exists(filePath) ? File.fromPath(filePath).readTextSync() : null);
  return {
    read: () => read(logPath) ?? "",
    append: (text) => File.fromPath(logPath).appendTextSync(text),
    replace: (text) => File.fromPath(logPath).writeTextSync(text),
    readState: () => read(statePath),
    writeState: (text) => File.fromPath(statePath).writeTextSync(text),
  };
}

/** Opens the log on first use. A log that cannot be opened is given up on for this run: it must never break the app. */
function start(): Running | null {
  if (running || broken) return running;
  try {
    const now = Date.now();
    const log = new DeviceLog(fileStore(), now);
    const meter = new UseMeter(now);
    const presence = getGlassesPresence();
    meter.set("link", presence.connected, now);
    meter.set("worn", presence.worn === true, now);
    meter.set("screen", shell.isScreenOn(), now);
    running = { log, repeats: new Repeats(), meter, battery: new BatteryLines(meter), presence };
    write(`START Faceclaw ${FACECLAW_VERSION} with CrossPlay, start ${log.boot}, ${global.isIOS ? "iOS" : "Android"}`);
    onGlassesPresenceChanged(presenceChanged);
    shell.onBatteryLevelsChanged(() => batteryLine());
    batteryLine();
  } catch (error) {
    broken = true;
    console.warn(`CrossPlay device log could not start: ${error}`);
  }
  return running;
}

function write(text: string): void {
  const state = running;
  if (!state) return;
  const now = new Date();
  for (const line of state.repeats.next(text)) state.log.add(logLine(now, line));
}

function batteryLine(reason?: string): void {
  const state = running;
  if (!state) return;
  const levels = shell.getBatteryLevels();
  const line = state.battery.line(
    { glasses: levels.headset, charging: levels.headsetCharging, ring: levels.ring, case: levels.case, watch: null },
    Date.now(),
    reason,
  );
  if (line) write(line);
}

function presenceChanged(presence: GlassesPresence): void {
  const state = running;
  if (!state) return;
  const before = state.presence;
  state.presence = presence;
  const now = Date.now();
  if (presence.connected !== before.connected) {
    // The level is reported again after a reconnect: a BATTERY line here marks where the gap began.
    if (!presence.connected) batteryLine("link down");
    state.meter.set("link", presence.connected, now);
    write(`LINK ${presence.connected ? "up" : "down"}`);
  }
  if (presence.worn !== before.worn) {
    state.meter.set("worn", presence.worn === true, now);
    write(`WORN ${presence.worn === null ? "unknown" : presence.worn ? "on" : "off"}`);
  }
}

/** A line of the dashboard controller's trace. */
export function noteDeviceLog(text: string): void {
  try {
    if (start()) write(text);
  } catch (error) {
    console.warn(`CrossPlay device log: ${error}`);
  }
}

/** The display went on or off. Off is when the lines held in memory are written and the log may be sent. */
export function deviceLogScreen(on: boolean): void {
  try {
    const state = start();
    if (!state) return;
    state.meter.set("screen", on, Date.now());
    write(`SCREEN ${on ? "on" : "off"}`);
    if (on) return;
    state.log.flush();
    if (getBooleanSetting(DEVICE_LOG_KEYS.upload, false) && !sending && uploadDue(Date.now(), lastTryMs, state.log.unsent())) {
      void sendDeviceLogNow();
    }
  } catch (error) {
    console.warn(`CrossPlay device log: ${error}`);
  }
}

const put: Put = async (url, headers, body) => {
  const response = await fetchTextWithUserAgent(url, { method: "PUT", headers, body, timeoutMs: UPLOAD_TIMEOUT_MS });
  return { status: response.status, text: await response.text() };
};

/** Sends the log to the address in the settings, whether or not sending by itself is on. */
export async function sendDeviceLogNow(): Promise<SendResult> {
  const fail = (message: string): SendResult => ({ ok: false, message, chars: 0 });
  const state = start();
  if (!state) return fail("The device log could not be opened on this phone.");
  const address = getStringSetting(DEVICE_LOG_KEYS.address, "").trim();
  if (!address) return fail("Set the log address first.");
  const bad = addressError(address);
  if (bad) return fail(bad);
  if (sending) return fail("The log is being sent.");
  sending = true;
  lastTryMs = Date.now();
  try {
    batteryLine("upload");
    const result = await sendDeviceLog(
      put,
      { address, user: getStringSetting(DEVICE_LOG_KEYS.user, "").trim(), password: getStringSetting(DEVICE_LOG_KEYS.password, "") },
      state.log,
      { version: `${FACECLAW_VERSION}-crossplay`, upMs: () => Date.now() - startedAt, nowMs: () => Date.now() },
    );
    lastResult = `${new Date().toTimeString().slice(0, 5)} ${result.message}`;
    write(result.ok ? `UPLOAD ok chars=${result.chars}` : `UPLOAD failed: ${result.message}`);
    return result;
  } catch (error) {
    return fail(`The log could not be sent (${error}).`);
  } finally {
    sending = false;
  }
}

/** The newest lines, for the page on the glasses. */
export function deviceLogTail(count: number): string {
  try {
    const state = start();
    if (!state) return "The device log could not be opened on this phone.";
    return state.log.tail(count).join("\n") || "Nothing yet.";
  } catch (error) {
    return `The device log could not be read (${error}).`;
  }
}

/** One line on where the log stands: how much is kept, how much is unsent, and how the last send went. */
export function deviceLogStatus(): string {
  const state = start();
  if (!state) return "The device log could not be opened on this phone.";
  const kb = (chars: number) => `${Math.max(chars > 0 ? 1 : 0, Math.round(chars / 1024))} KB`;
  return `${kb(state.log.kept())} kept on the phone, ${kb(state.log.unsent())} not sent.${lastResult ? ` Last send: ${lastResult}` : ""}`;
}
