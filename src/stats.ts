/**
 * The classifier's counters, per session.
 *
 * **The counters are the plugin's own memory of what it did.** They answer
 * one question: how much of the work the model did, and how much of it the
 * cache saved. They are written to disk so the TUI half - which runs in
 * another process - can read them.
 *
 * **The file is small and rewritten whole.** Every session's counters live in
 * one JSON file, and it is written only when a counter changed and not more
 * than once a second, so a busy session does not turn into a stream of
 * writes to the disk.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import type { Verdict } from "./types.ts"

export interface Counters {
  /** Commands the classifier allowed. */
  allowed: number
  /** Commands the classifier denied. */
  denied: number
  /** Commands the classifier could not settle, so the person decided. */
  asked: number
  /** Commands answered from the cache instead of from the model. */
  cached: number
}

export function emptyCounters(): Counters {
  return { allowed: 0, denied: 0, asked: 0, cached: 0 }
}

/**
 * Where the counters live.
 *
 * **The file is inside the cache directory.** The classifier's cache and its
 * counters belong together, and both live in the user's cache directory.
 */
export function statsFile(): string {
  return path.join(homedir(), ".cache", "opencode-classifier", "stats.json")
}

/** How long a write is delayed so a burst of verdicts becomes one write. */
const WRITE_DELAY_MS = 1000

interface StoredStats {
  version: 1
  sessions: Record<string, Counters>
}

/**
 * The counters, kept in memory and written out in batches.
 */
export class Stats {
  private readonly sessions = new Map<string, Counters>()
  private dirty = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly file: string

  constructor(file = statsFile()) {
    this.file = file
    this.load()
  }

  private load() {
    try {
      if (!existsSync(this.file)) return
      const parsed = JSON.parse(readFileSync(this.file, "utf8")) as StoredStats
      if (parsed?.version !== 1 || !parsed.sessions || typeof parsed.sessions !== "object") return
      for (const [sessionID, counters] of Object.entries(parsed.sessions)) {
        this.sessions.set(sessionID, { ...emptyCounters(), ...counters })
      }
    } catch {
      // Counters that cannot be read are zero counters.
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
   * **A cached command counts as both.** It has a verdict - allow, deny or
   * ask - and it was answered without the model, so the cache counter says
   * how much work the model did not do.
   */
  record(sessionID: string | undefined, verdict: Verdict, cached = false) {
    const counters = this.counters(sessionID)
    if (!counters) return
    if (verdict === "allow") counters.allowed++
    else if (verdict === "deny") counters.denied++
    else counters.asked++
    if (cached) counters.cached++
    this.dirty = true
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
    if (!counters) return
    counters.cached++
    this.dirty = true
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

  /** Writes the counters, if anything changed. */
  flush() {
    if (!this.dirty) return
    this.dirty = false
    try {
      mkdirSync(path.dirname(this.file), { recursive: true })
      const payload: StoredStats = { version: 1, sessions: Object.fromEntries(this.sessions) }
      const temporary = `${this.file}.${process.pid}.tmp`
      writeFileSync(temporary, JSON.stringify(payload))
      // The rename is atomic, so a reader never sees a half-written file.
      renameSync(temporary, this.file)
    } catch {
      // Counters are a convenience. Failing to persist them is not an error.
    }
  }
}

/**
 * Reads the counters of one session from disk.
 *
 * **The TUI half runs in another process.** It cannot ask the server half
 * for the counters, so it reads the same file the server half writes.
 */
export function readCounters(sessionID: string, file = statsFile()): Counters {
  try {
    if (!existsSync(file)) return emptyCounters()
    const parsed = JSON.parse(readFileSync(file, "utf8")) as StoredStats
    if (parsed?.version !== 1 || !parsed.sessions) return emptyCounters()
    return { ...emptyCounters(), ...(parsed.sessions[sessionID] ?? {}) }
  } catch {
    return emptyCounters()
  }
}
