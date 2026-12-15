import { execFile } from "node:child_process";
import { createConnection } from "node:net";
import { isAbsolute } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

/** @typedef {{pid: number, name: string, argv: string[]}} Foreground */
/** @typedef {{transcript: string|null, session?: string}} Session */
/**
 * @callback TaskPublisher
 * @param {"omp"|"codex"} kind
 * @param {Session} session
 * @param {(foreground: Foreground) => boolean} owns
 * @param {() => boolean} [current]
 * @returns {Promise<boolean>}
 */

const exec = promisify(execFile);
const control = /[\x00-\x1f\x7f-\x9f]/;

/** @param {unknown} path */
export function transcriptPath(path) {
  return typeof path === "string" && isAbsolute(path) && /\.jsonl$/i.test(path) && !control.test(path)
    && (process.platform !== "win32" || /^(?:[a-z]:[\\/]|\\\\)/i.test(path)) ? path : null;
}

/** @param {string} path @returns {Promise<boolean>} */
function isListening(path) {
  // hc get/label can start a core. Don't invoke them for a dead inherited endpoint.
  return new Promise(resolve => {
    const socket = createConnection(path);
    /** @param {boolean} connected */
    const done = (connected) => { socket.destroy(); resolve(connected); };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.setTimeout(500, () => done(false));
  });
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{run?: typeof exec, listening?: typeof isListening, settle?: () => Promise<unknown>}} [io]
 * @returns {TaskPublisher|null}
 */
export function taskPublisher(env = process.env, { run = exec, listening = isListening, settle = () => delay(550) } = {}) {
  const { HC_TERMINAL_ID: id, HC_TERMINAL_SOCKET: socket } = env;
  if (!id || !/^t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/.test(id) || !socket || control.test(socket)
    || !(process.platform === "win32" ? /^\\\\\.\\pipe\\.+$/i.test(socket) : isAbsolute(socket))) return null;
  // The terminal id is local to the core that issued it, not to the user's HC_SOCKET.
  const options = { env: { ...env, HC_SOCKET: socket }, timeout: 1_500, windowsHide: true };

  return async (kind, session, owns, current = () => true) => {
    try {
      if (!current() || !await listening(socket)) return false;
      for (let attempt = 0; attempt < 2 && current(); attempt++) {
        const { stdout } = await run("hc", ["get", id, "--json"], options);
        const terminal = JSON.parse(String(stdout));
        if (terminal?.address !== id || terminal.state !== "live") return false;
        const foreground = terminal.foreground;
        if (Number.isSafeInteger(foreground?.pid) && foreground.pid > 0 && owns(foreground)) {
          if (!current()) return false;
          await run("hc", ["label", id, `powertools.tasks=${JSON.stringify({ kind, pid: foreground.pid, ...session })}`], options);
          return true;
        }
        // Core samples foreground jobs every 500 ms; a startup hook can beat the first sample.
        if (attempt === 0 && current()) await settle();
      }
    } catch { /* Reporting is optional, including when Core or hc is unavailable. */ }
    return false;
  };
}
