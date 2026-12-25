/**
 * The device log: a plain-text record, kept on the phone, of what the glasses
 * and the app did. It is there to work out afterwards why something went
 * wrong and where the battery went, and it can be sent to the wearer's own
 * server, where a daily report reads the BATTERY lines.
 *
 * Nothing here talks to the glasses. Every line is made from something the
 * app was already told (a battery report, a connection change, the screen
 * going on or off), so keeping the log costs the glasses no power: it sends
 * them nothing, asks them nothing and runs no timer.
 *
 * No NativeScript imports: this module is compiled and run under plain node
 * by tests/device-log.test.cjs. The file and network halves are in
 * device-log-runtime.ts.
 */

/** Where the settings are stored. Read by the runtime, declared in device-log-settings.ts. */
export const DEVICE_LOG_KEYS = {
  upload: "crossplay.deviceLog.upload",
  address: "crossplay.deviceLog.address",
  user: "crossplay.deviceLog.user",
  password: "crossplay.deviceLog.password",
} as const;

/** The name the server files this log under. */
export const DEVICE_LOG_NAME = "faceclaw-g2";

export const MAX_LINE_CHARS = 400;
/** The log on the phone is cut back to half of this when it passes it. */
export const MAX_LOG_CHARS = 400_000;
/** The server takes a JSON body under 96 KiB, and a character can take several bytes there. */
export const UPLOAD_CHUNK_CHARS = 24_000;
/** Enough for a whole log in one go. */
export const UPLOAD_MAX_CHUNKS = 20;
/** The log is not sent by itself more often than this. */
export const UPLOAD_GAP_MS = 30 * 60 * 1000;
/** Lines are written to the file this many at a time, and whenever the screen goes off. */
export const FLUSH_LINES = 40;

const two = (n: number) => String(n).padStart(2, "0");

/**
 * One line of the log. The shape is KOReader's (`MM/DD/YY-HH:MM:SS INFO  `),
 * which the reports on the server already read.
 */
export function logLine(at: Date, text: string): string {
  const clean = text.replace(/\s+/g, " ").trim().slice(0, MAX_LINE_CHARS);
  const day = `${two(at.getMonth() + 1)}/${two(at.getDate())}/${two(at.getFullYear() % 100)}`;
  return `${day}-${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())} INFO  CrossPlay ${clean}`;
}

/**
 * Holds back a line that repeats the one before it, and says how often it
 * came once something else does, so one event in a loop cannot fill the log.
 */
export class Repeats {
  private last: string | null = null;
  private count = 0;

  /** The lines to write for `text`. */
  next(text: string): string[] {
    if (text === this.last) {
      this.count++;
      return [];
    }
    const out = this.count > 0 ? [`(the line before came ${this.count} more time${this.count === 1 ? "" : "s"})`, text] : [text];
    this.last = text;
    this.count = 0;
    return out;
  }
}

export type UseKind = "link" | "screen" | "worn";

/** What the glasses were doing between two BATTERY lines, in whole seconds. */
export interface Use {
  /** Time on the clock. */
  wall: number;
  /** Connected to the phone. */
  link: number;
  /** Connected with the display on. */
  screen: number;
  /** Connected and on a head. */
  worn: number;
  /** How often the display came on. */
  wakes: number;
}

/**
 * Adds up how long the glasses were connected, lit and worn. It is told when
 * each of those changes and reads no clock of its own. The display and the
 * wear state only count while connected: with no link the app does not know
 * what the glasses are doing.
 */
export class UseMeter {
  private readonly on: Record<UseKind, boolean> = { link: false, screen: false, worn: false };
  private readonly total: Record<UseKind, number> = { link: 0, screen: 0, worn: 0 };
  private wakes = 0;
  private since: number;
  private mark: number;

  constructor(nowMs: number) {
    this.since = nowMs;
    this.mark = nowMs;
  }

  set(kind: UseKind, on: boolean, nowMs: number): void {
    this.settle(nowMs);
    if (kind === "screen" && on && !this.on.screen) this.wakes++;
    this.on[kind] = on;
  }

  /** The use since the last call, and a fresh start. Whatever is on stays on. */
  take(nowMs: number): Use {
    this.settle(nowMs);
    const seconds = (ms: number) => Math.round(ms / 1000);
    const use: Use = {
      wall: seconds(nowMs - this.since),
      link: seconds(this.total.link),
      screen: seconds(this.total.screen),
      worn: seconds(this.total.worn),
      wakes: this.wakes,
    };
    this.total.link = this.total.screen = this.total.worn = 0;
    this.wakes = 0;
    this.since = nowMs;
    return use;
  }

  private settle(nowMs: number): void {
    const passed = Math.max(0, nowMs - this.mark);
    this.mark = Math.max(this.mark, nowMs);
    if (!this.on.link) return;
    this.total.link += passed;
    if (this.on.screen) this.total.screen += passed;
    if (this.on.worn) this.total.worn += passed;
  }
}

/** The battery levels the app already shows in its top bar. */
export interface Levels {
  glasses: number | null;
  charging: boolean | null;
  ring: number | null;
  case: number | null;
  watch: number | null;
}

/**
 * Decides when a BATTERY line is due and writes its text:
 *
 *   BATTERY 87% discharging (level; ring 64%; case 100%) [use prev=88 wall=1260 link=1260 screen=312 worn=1260 wakes=9]
 *
 * A line is due at the first reading, when the glasses' level changes, when
 * they go on or off the charger, and when the caller gives a reason of its
 * own (a connection change, an upload). The `use` part says what the glasses
 * did since the line before, which is what lets the report tell an hour with
 * the display on from an hour in a pocket.
 */
export class BatteryLines {
  private last: { level: number; charging: boolean } | null = null;

  constructor(private readonly meter: UseMeter) {}

  /** The text of the line, or null when none is due. There is never one while the glasses' level is unknown. */
  line(levels: Levels, nowMs: number, reason?: string): string | null {
    const level = levels.glasses;
    if (level === null || !Number.isFinite(level)) return null;
    const charging = levels.charging === true;
    const before = this.last;
    const why =
      reason ||
      (!before ? "first reading" : charging !== before.charging ? (charging ? "on charge" : "off charge") : level !== before.level ? "level" : "");
    if (!why) return null;
    const use = this.meter.take(nowMs);
    this.last = { level, charging };
    const others = (["ring", "case", "watch"] as const)
      .filter((name) => levels[name] !== null)
      .map((name) => `${name} ${levels[name]}%`);
    const head = `BATTERY ${level}% ${charging ? "charging" : "discharging"} (${[why, ...others].join("; ")})`;
    if (!before) return head;
    return `${head} [use prev=${before.level} wall=${use.wall} link=${use.link} screen=${use.screen} worn=${use.worn} wakes=${use.wakes}]`;
  }
}

/** Where the log is kept. The runtime gives one backed by two files. */
export interface LogStore {
  /** The whole log, "" when there is none. */
  read(): string;
  append(text: string): void;
  replace(text: string): void;
  /** The small record of what has been sent. */
  readState(): string | null;
  writeState(text: string): void;
}

/** A piece of the log on its way to the server, which tells repeats apart by `gen` and `from`. */
export interface Chunk {
  gen: number;
  from: number;
  text: string;
}

/**
 * The log on the phone and how much of it the server has. Lines are held in
 * memory and written a batch at a time. When the file passes its limit the
 * oldest half is dropped, which starts a new generation: the server counts
 * offsets per generation, so nothing is taken for a repeat.
 */
export class DeviceLog {
  /** Characters in the file. */
  private length: number;
  /** Characters of this generation the server has. */
  private sent = 0;
  private gen: number;
  private pending: string[] = [];
  private pendingChars = 0;
  /** How many times the app has started, for the server's header line. */
  readonly boot: number;

  constructor(
    private readonly store: LogStore,
    nowMs: number,
    private readonly maxChars = MAX_LOG_CHARS,
  ) {
    this.length = store.read().length;
    // A generation no earlier install used, so a reinstall's first lines are not taken for old ones.
    this.gen = Math.floor(nowMs / 1000);
    let boot = 0;
    try {
      const saved = JSON.parse(store.readState() ?? "null") as { gen?: unknown; sent?: unknown; boot?: unknown } | null;
      if (saved && typeof saved.gen === "number" && typeof saved.sent === "number") {
        this.gen = saved.gen;
        this.sent = Math.min(Math.max(0, saved.sent), this.length);
      }
      if (saved && typeof saved.boot === "number") boot = saved.boot;
    } catch {
      // No record: everything on the phone counts as unsent.
    }
    this.boot = boot + 1;
    this.save();
  }

  add(line: string): void {
    this.pending.push(line);
    this.pendingChars += line.length + 1;
    if (this.pending.length >= FLUSH_LINES) this.flush();
  }

  /** Writes the lines held in memory to the file. */
  flush(): void {
    if (this.pending.length === 0) return;
    const text = `${this.pending.join("\n")}\n`;
    this.pending = [];
    this.pendingChars = 0;
    this.store.append(text);
    this.length += text.length;
    if (this.length > this.maxChars) this.trim();
  }

  /** Characters the server does not have yet. */
  unsent(): number {
    return this.length + this.pendingChars - this.sent;
  }

  /** Characters kept on the phone. */
  kept(): number {
    return this.length + this.pendingChars;
  }

  /** The next piece to send, ending at the end of a line, or null when the server has it all. */
  next(maxChars = UPLOAD_CHUNK_CHARS): Chunk | null {
    this.flush();
    if (this.sent >= this.length) return null;
    const text = this.store.read();
    let end = Math.min(text.length, this.sent + maxChars);
    if (end < text.length) {
      const lineEnd = text.lastIndexOf("\n", end - 1);
      if (lineEnd >= this.sent) end = lineEnd + 1;
    }
    return { gen: this.gen, from: this.sent, text: text.slice(this.sent, end) };
  }

  /** The server took the piece. A piece from before a cut is ignored: its lines are still on the phone and go again. */
  accepted(chunk: Chunk): void {
    if (chunk.gen !== this.gen || chunk.from !== this.sent) return;
    this.sent += chunk.text.length;
    this.save();
  }

  /**
   * The server said it already had a piece. It may have, after an answer that
   * was lost, or its record may be ahead of what it stored. Starting a
   * generation sends the piece again: a line twice on the server is put right
   * by the report, a line missing is not.
   */
  regenerate(nowMs: number): void {
    this.gen = Math.max(this.gen + 1, Math.floor(nowMs / 1000));
    this.save();
  }

  /** The newest `count` lines, oldest first, without the date and the marker: `08:05:07 SCREEN on`. */
  tail(count: number): string[] {
    this.flush();
    if (count <= 0) return [];
    return this.store
      .read()
      .split("\n")
      .filter((line) => line !== "")
      .slice(-count)
      .map((line) => line.replace(/^\d\d\/\d\d\/\d\d-(\d\d:\d\d:\d\d) INFO  CrossPlay /, "$1 "));
  }

  private trim(): void {
    const text = this.store.read();
    const cut = text.indexOf("\n", text.length - Math.floor(this.maxChars / 2)) + 1;
    const kept = cut > 0 ? text.slice(cut) : "";
    const dropped = text.length - kept.length;
    this.store.replace(kept);
    this.length = kept.length;
    this.sent = Math.max(0, this.sent - dropped);
    this.gen += 1;
    this.save();
  }

  private save(): void {
    this.store.writeState(JSON.stringify({ gen: this.gen, sent: this.sent, boot: this.boot }));
  }
}

/** Whether the log should be sent now without being asked: something is unsent and the last try was long enough ago. */
export function uploadDue(nowMs: number, lastTryMs: number, unsentChars: number, gapMs = UPLOAD_GAP_MS): boolean {
  return unsentChars > 0 && nowMs - lastTryMs >= gapMs;
}

/** The body of one upload, as the server's `PUT /inbox/log` reads it. */
export function uploadBody(chunk: Chunk, about: { version: string; boot: number; upMs: number }): string {
  return JSON.stringify({
    dev: DEVICE_LOG_NAME,
    fw: about.version,
    boot: about.boot,
    gen: chunk.gen,
    from: chunk.from,
    up_ms: Math.round(about.upMs),
    log: chunk.text,
  });
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** The Authorization header for a name and password (HTTP Basic, UTF-8). */
export function basicAuth(user: string, password: string): string {
  const bytes: number[] = [];
  for (const char of `${user}:${password}`) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
  }
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += BASE64[a >> 2] + BASE64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? "=" : BASE64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? "=" : BASE64[c & 63];
  }
  return `Basic ${out}`;
}

/** Why an address cannot be used, or null when it can: the log says what the wearer did and when, so it only goes over https. */
export function addressError(address: string): string | null {
  if (!address) return null;
  return /^https:\/\/[^\s/@]+\/\S+$/.test(address) ? null : "Use an https:// address with its path, such as https://example.com/inbox/log";
}

export interface LogServer {
  address: string;
  user: string;
  password: string;
}

export interface SendResult {
  ok: boolean;
  message: string;
  /** Characters the server stored this time. */
  chars: number;
}

/** The one request the log makes, given by the runtime so this file needs no network code. */
export type Put = (url: string, headers: Record<string, string>, body: string) => Promise<{ status: number; text: string }>;

/**
 * Sends what the server does not have, a piece at a time. It stops at the
 * first refusal, and what was not sent goes next time.
 */
export async function sendDeviceLog(
  put: Put,
  server: LogServer,
  log: DeviceLog,
  about: { version: string; upMs: () => number; nowMs: () => number },
): Promise<SendResult> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (server.user || server.password) headers.Authorization = basicAuth(server.user, server.password);
  let chars = 0;
  let again = false;
  for (let i = 0; i < UPLOAD_MAX_CHUNKS; i++) {
    const chunk = log.next();
    if (!chunk) break;
    let answer: { status: number; text: string };
    try {
      answer = await put(server.address, headers, uploadBody(chunk, { version: about.version, boot: log.boot, upMs: about.upMs() }));
    } catch {
      return { ok: false, message: "The log server could not be reached.", chars };
    }
    if (answer.status === 401 || answer.status === 403) return { ok: false, message: "The log server refused the name or password.", chars };
    if (answer.status < 200 || answer.status >= 300) return { ok: false, message: `The log server answered ${answer.status}.`, chars };
    let duplicate = false;
    try {
      duplicate = (JSON.parse(answer.text) as { dup?: unknown } | null)?.dup === true;
    } catch {
      return { ok: false, message: "That address answered, but not as a log server does.", chars };
    }
    if (duplicate && !again) {
      again = true;
      log.regenerate(about.nowMs());
      continue;
    }
    log.accepted(chunk);
    chars += chunk.text.length;
  }
  return { ok: true, message: chars > 0 ? `Sent ${chars} characters.` : "Nothing new to send.", chars };
}
