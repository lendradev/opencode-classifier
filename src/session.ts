/**
 * Where the plugin keeps what it remembers.
 *
 * **The plugin's cache directory holds everything the plugin writes.** The
 * verdicts and the counters live side by side, and the session files inside
 * it are named after the session they belong to.
 */
import { homedir } from "node:os"
import path from "node:path"

/** The plugin's cache directory. */
export function cacheDir(): string {
  return path.join(homedir(), ".cache", "opencode-classifier")
}

/**
 * The name a session's files carry.
 *
 * **A session id is opaque, and an opaque id does not decide a path.** The
 * characters that could walk out of the directory or out of a name are
 * replaced, so the id stays a name and nothing else.
 */
export function sessionFileName(sessionID: string): string {
  return sessionID.replace(/[^A-Za-z0-9._-]/g, "_")
}
