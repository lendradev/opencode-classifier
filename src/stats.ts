/**
 * The classifier's counters, per session.
 *
 * **The counters are the plugin's own memory of what it did.** They answer
 * one question: how much of the work the model did, and how much of it the
 * cache saved. They are written to disk so the TUI half - which runs in
 * another process - can read them.
 *
 * **One file per session.** A session's counters are its own, and a session
 * that writes them must not rewrite what another session wrote. One shared
 * file made every writer a writer of everyone's numbers: the last one to
 * flush won, and the others' counters vanished until they were written
 * again. A file per session cannot touch another session's numbers.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { Verdict } from "./types.ts"
import { cacheDir, sessionFileName } from "./session.ts"

export interface Counters {
  /** Commands the classifier allowed. */
  allowed: number
  /** Commands the classifier blocked. */
  denied: number
  /** Commands answered from the cache instead of from the model. */
  cached: number
  /** Blocks the user's own words cannot clear - a security boundary. */
  hardDenied: number
  /** Blocks the user's own words can clear - a destructive mistake. */
  softDenied: number
  /**
   * Commands the classifier never judged because the model was unreachable.
   *
   * **An outage is not a block.** The count is separate so a number that
   * says "the classifier refused this" does not quietly include the calls
   * the classifier never saw.
   */
  unavailable: number
}

export function emptyCounters(): Counters {
  return { allowed: 0, denied: 0, cached: 0, hardDenied: 0, softDenied: 0, unavailable: 0 }
}

/**
 * Two sets of counters, put together.
 *
 * **The larger number wins, not the sum.** Two processes can find the old
 * file at the same time and both take it over, and adding the numbers twice
 * would count work that never happened.
 */
function mergeCounters(left: Counters, right: Counters): Counters {
  return {
    allowed: Math.max(left.allowed, right.allowed),
    denied: Math.max(left.denied, right.denied),
    cached: Math.max(left.cached, right.cached),
    hardDenied: Math.max(left.hardDenied, right.hardDenied),
    softDenied: Math.max(left.softDenied, right.softDenied),
    unavailable: Math.max(left.unavailable, right.unavailable),
  }
}

/**
 * Where the counters live.
 *
 * **The directory is inside the cache directory.** The classifier's cache and
 * its counters belong together, and both live in the user's cache directory.
 */
export function statsDir(): string {
  return path.join(cacheDir(), "stats")
}

/**
 * The file one session's counters live in.
 *
 * **The name is the session id, made safe for a filename.** A session id is
 * opaque, and an opaque id is not allowed to decide where a file is written.
 */
export function statsFile(sessionID: string, dir = statsDir()): string {
  return path.join(dir, `${sessionFileName(sessionID)}.json`)
}

/** How long a write is delayed so a burst of verdicts becomes one write. */
const WRITE_DELAY_MS = 1000

interface StoredStats {
  version: 1
  sessionID: string
  counters: Counters
}

/**
 * The counters, kept in memory and written out in batches.
 *
 * **Only the sessions that changed are written.** A file per session is
 * small, but writing a session's file that did not change is still a write
 * to the disk, and the disk is the one thing here worth sparing.
 */
export class Stats {
  private readonly sessions = new Map<string, Counters>()
  private readonly dirty = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly dir: string

  constructor(dir = statsDir()) {
    this.dir = dir
    this.load()
  }

  private load() {
    try {
      if (existsSync(this.dir)) {
        for (const name of readdirSync(this.dir)) {
          if (!name.endsWith(".json")) continue
          const sessionID = name.slice(0, -".json".length)
          const stored = this.readStored(path.join(this.dir, name))
          if (!stored) continue
          this.sessions.set(stored.sessionID ?? sessionID, { ...emptyCounters(), ...stored.counters })
        }
      }
    } catch {
      // Counters that cannot be read are zero counters.
    }
    this.migrateLegacy()
  }

  private readStored(file: string): StoredStats | undefined {
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as StoredStats
      if (parsed?.version !== 1 || !parsed.counters) return undefined
      return parsed
    } catch {
      return undefined
    }
  }

  /**
   * Moves the counters of the old single file into files per session.
   *
   * **The old file is one file for every session**, so it is the thing that
   * let one session erase another's counters. It is read once, its counters
   * are kept, and it is removed so nothing reads it again.
   */
  private migrateLegacy() {
    const legacy = path.join(path.dirname(this.dir), "stats.json")
    try {
      if (!existsSync(legacy)) return
      const parsed = JSON.parse(readFileSync(legacy, "utf8")) as { version?: number; sessions?: Record<string, Counters> }
      if (parsed?.version === 1 && parsed.sessions && typeof parsed.sessions === "object") {
        for (const [sessionID, counters] of Object.entries(parsed.sessions)) {
          const merged = { ...emptyCounters(), ...counters }
          const known = this.sessions.get(sessionID)
          this.sessions.set(sessionID, known ? mergeCounters(known, merged) : merged)
          this.dirty.add(sessionID)
        }
      }
      rmSync(legacy, { force: true })
    } catch {
      // A legacy file that cannot be read is left where it is.
    }
  }

  private counters(sessionID: string | undefined): Counters | undefined {
    if (!sessionID) return undefined
    let counters = this.sessions.get(sessionID)
    if (!counters) {
      counters = emptyCounters()
      this.sessions.set(sessionID, counters)
    }
    return counters
  }

  /**
   * Records one command.
   *
   * **A cached command counts as both.** It has a verdict - allow or deny -
   * and it was answered without the model, so the cache counter says how
   * much work the model did not do.
   *
   * **A block is counted by what it is.** A hard block is a security
   * boundary the user's words cannot clear, and a soft one is a destructive
   * mistake the user can clear - two different things to have happened, so
   * they get two counters.
   */
  record(sessionID: string | undefined, verdict: Verdict, cached = false, hard = false) {
    const counters = this.counters(sessionID)
    if (!counters || !sessionID) return
    if (verdict === "allow") counters.allowed++
    else {
      counters.denied++
      if (hard) counters.hardDenied++
      else counters.softDenied++
    }
    if (cached) counters.cached++
    this.dirty.add(sessionID)
    this.schedule()
  }

  /**
   * Records a command the classifier never judged.
   *
   * **The model was not reached, so there is no verdict to count.** The
   * outage gets its own counter - a number that says the classifier was
   * down is not a number that says the classifier blocked something.
   */
  outage(sessionID: string | undefined) {
    const counters = this.counters(sessionID)
    if (!counters || !sessionID) return
    counters.unavailable++
    this.dirty.add(sessionID)
    this.schedule()
  }

  /**
   * Records a verdict that was served from the cache.
   *
   * **This is the number that says how much model work was saved.** A hit is
   * counted every time a verdict comes from the cache, while the verdict
   * itself is counted once per command - so the two numbers answer two
   * different questions and can be read together.
   */
  hit(sessionID: string | undefined) {
    const counters = this.counters(sessionID)
    if (!counters || !sessionID) return
    counters.cached++
    this.dirty.add(sessionID)
    this.schedule()
  }

  /** The counters of one session. */
  read(sessionID: string): Counters {
    return { ...emptyCounters(), ...(this.sessions.get(sessionID) ?? {}) }
  }

  private schedule() {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.flush()
    }, WRITE_DELAY_MS)
    // The timer must not keep the process alive on its own.
    this.timer.unref?.()
  }

  /** Writes the counters of the sessions that changed. */
  flush() {
    if (this.dirty.size === 0) return
    const sessions = [...this.dirty]
    this.dirty.clear()
    try {
      mkdirSync(this.dir, { recursive: true })
      for (const sessionID of sessions) {
        const counters = this.sessions.get(sessionID)
        if (!counters) continue
        const file = statsFile(sessionID, this.dir)
        const payload: StoredStats = { version: 1, sessionID, counters }
        const temporary = `${file}.${process.pid}.tmp`
        writeFileSync(temporary, JSON.stringify(payload))
        // The rename is atomic, so a reader never sees a half-written file.
        renameSync(temporary, file)
      }
    } catch {
      // Counters are a convenience. Failing to persist them is not an error.
    }
  }
}

/**
 * Reads the counters of one session from disk.
 *
 * **The TUI half runs in another process.** It cannot ask the server half
 * for the counters, so it reads the session's file the server half writes.
 */
export function readCounters(sessionID: string, dir = statsDir()): Counters {
  const stored = (() => {
    try {
      const file = statsFile(sessionID, dir)
      if (!existsSync(file)) return undefined
      return JSON.parse(readFileSync(file, "utf8")) as StoredStats
    } catch {
      return undefined
    }
  })()
  if (!stored || stored.version !== 1 || !stored.counters) return emptyCounters()
  return { ...emptyCounters(), ...stored.counters }
}
