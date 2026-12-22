import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

/**
 * The classifier's memory of what it already judged.
 *
 * **The key is the command and the context that could change the verdict.**
 * A command judged once in a session where the user had not asked for it is
 * not the same command judged later in a session where they had, so the
 * context is part of the key.
 *
 * **The cache is not a security decision.** It holds the verdict for a
 * command the plugin already ran the model on. A command the rules deny never
 * reaches the model at all, so nothing is remembered about it.
 */
export interface CacheEntry {
  verdict: "allow" | "ask" | "deny"
  reason: string
  rule?: string
  /** The command as it was judged, kept so a similar one can be matched. */
  command: string
  /** The context as it was judged. */
  context: string
  /** The session the judgment was made in. */
  sessionID?: string
  /** When the entry stops being usable, in milliseconds since the epoch. */
  expiresAt?: number
}

export interface SemanticCache {
  get: (key: string) => CacheEntry | undefined
  set: (key: string, entry: CacheEntry) => void
  clear: () => void
  /** Looks for an entry that is similar enough to stand in for the key. */
  findSimilar: (command: string, context: string, sessionID?: string) => CacheEntry | undefined
  /** Forgets the entries for a command, so the next attempt is judged again. */
  forget: (command: string, sessionID?: string) => void
  /** The similarity two commands need to share a verdict. */
  readonly threshold: number
  readonly size: number
}

/**
 * The verbs a command runs.
 *
 * **A similarity score does not know what a command does.** `cat .env.local`
 * and `mv .env.local .env.cache` are alike in their characters and opposites
 * in what they do, so the verbs are compared separately - and a command that
 * acts in a different way than the one it is matched against is not the same
 * act, whatever its characters look like.
 *
 * **Only the verbs are compared, not the arguments.** A command that names a
 * different file is still the same act, and `cat a.txt` and `cat b.txt` are
 * the same kind of thing to do. The redirection is not a verb either - it is
 * where the output goes, not what the command does.
 */
export function commandVerbs(command: string): string[] {
  const verbs = new Set<string>()
  for (const part of normalize(command).split(" | ")) {
    const words = part.split(" ").filter(Boolean)
    // A redirection is not an act, and neither is the word before it.
    const verb = words.find((word) => !word.startsWith(">") && !word.startsWith("<")) ?? ""
    if (!verb || verb.startsWith(">") || verb.startsWith("<")) continue
    if (verb === "2" || verb === "1") continue
    verbs.add(verb)
  }
  return [...verbs].sort()
}

/**
 * How close two commands have to be to share a verdict.
 *
 * **Eighty percent, because a session that runs the same kind of command
 * over and over pays for the model every time.** The bar still has to clear
 * the difference between two commands that differ by a path, a flag, or a
 * verb: `cat .env.local` and `mv .env.local .env.cache` score 0.815, so at
 * eighty percent a read and a rename are the same act - which is why a
 * denial is never carried over by similarity, and why the entry that keeps
 * the verdict is only allowed to live for a few minutes.
 *
 * **The threshold is configurable.** The bar that protects the cache is the
 * one the user can raise or lower.
 */
export const SIMILARITY_THRESHOLD = 0.8

/**
 * The lowest threshold the configuration may set.
 *
 * **Eighty percent is the floor, because below it the shared verdict stops
 * being about the same act.** The pair that produced a stale denial - read
 * a file, rename it - scores 0.815, so a threshold under eighty is where a
 * read becomes a rename.
 *
 * **A denial is never carried over by similarity.** That rule lives in the
 * classifier, not here: only an allowance or a question is reused, because a
 * wrong allowance costs one more question while a wrong denial stops work
 * the user asked for.
 */
export const MIN_SIMILARITY_THRESHOLD = 0.8

/**
 * How long a cached verdict stays usable, in milliseconds.
 *
 * **Five minutes.** A verdict is about the conversation it was made in, and
 * a conversation moves on: the same command an hour later is a different act
 * and deserves a fresh look. Five minutes is long enough to catch the
 * repeats inside one task and short enough that a stale answer cannot
 * answer for a later one.
 */
export const CACHE_TTL_MS = 300_000

/**
 * The threshold a session runs with.
 *
 * **The configuration is clamped, not trusted.** A number outside the range
 * is a typo or a mistake, and it is brought back inside instead of being
 * allowed to make the cache match everything or nothing.
 */
export function resolveSimilarityThreshold(value?: number): number {
  if (typeof value !== "number" || Number.isNaN(value)) return SIMILARITY_THRESHOLD
  if (value < MIN_SIMILARITY_THRESHOLD) return MIN_SIMILARITY_THRESHOLD
  if (value > 1) return 1
  return value
}

/**
 * How long a cached verdict stays usable.
 *
 * **A configuration below the floor is lifted to it.** Zero would mean every
 * entry is dead on arrival, which is a cache that never hits.
 */
export function resolveTtl(value?: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return CACHE_TTL_MS
  if (value < 30_000) return 30_000
  return Math.min(value, CACHE_TTL_MS)
}

/**
 * The shape a command takes before it is compared.
 *
 * **Spacing and case are noise.** `cd /tmp  && ls` and `cd /tmp && ls` are the
 * same command, and a comparison that cannot see that would miss the repeats
 * the cache is for.
 */
export function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim()
}

/**
 * The character pairs of a string.
 */
function bigrams(text: string): Set<string> {
  const pairs = new Set<string>()
  for (let index = 0; index < text.length - 1; index++) {
    pairs.add(text.slice(index, index + 2))
  }
  if (text.length === 1) pairs.add(text)
  return pairs
}

/**
 * How similar two texts are, from zero to one.
 *
 * **The measure is mechanical.** It counts the character pairs two strings
 * share, the same way the reference implementation compares a rule list
 * against a ceiling. It is not a semantic match: it cannot tell that two
 * different commands mean the same thing, only that they are written alike.
 */
export function similarity(left: string, right: string): number {
  const a = normalize(left)
  const b = normalize(right)
  if (a === b) return 1
  if (!a.length || !b.length) return 0

  const pairsA = bigrams(a)
  const pairsB = bigrams(b)
  if (!pairsA.size || !pairsB.size) return 0

  let shared = 0
  for (const pair of pairsA) {
    if (pairsB.has(pair)) shared++
  }

  // The Dice coefficient over the two pair sets.
  return (2 * shared) / (pairsA.size + pairsB.size)
}

/**
 * The key for a judgment.
 *
 * **The context is hashed, not stored.** The transcript can be long, and the
 * key only has to tell two different situations apart.
 */
export function cacheKey(parts: {
  command: string
  cwd?: string
  sessionID?: string
  context?: string
  model?: string
}): string {
  const hash = createHash("sha256")
  hash.update(parts.command)
  hash.update("\u0000")
  hash.update(parts.cwd ?? "")
  hash.update("\u0000")
  hash.update(parts.sessionID ?? "")
  hash.update("\u0000")
  hash.update(parts.model ?? "")
  hash.update("\u0000")
  hash.update(parts.context ?? "")
  return hash.digest("hex")
}

/**
 * Where the cache lives when it is written to disk.
 *
 * **The disk copy is permanent.** The verdicts are the plugin's memory of
 * what it already judged, and throwing them away at every restart means
 * paying for the model again for work the plugin already settled. The file
 * lives in the user's cache directory, next to the counters.
 */
export function defaultCacheFile(): string {
  return path.join(homedir(), ".cache", "opencode-classifier", "semantic-cache.json")
}

interface StoredCache {
  version: 2
  entries: Array<[string, CacheEntry]>
}

/**
 * A cache held in memory, with a copy on disk.
 *
 * **The memory is the working set and the file is the durable one.** A lookup
 * never touches the disk, so the cache costs a read in RAM; the file is
 * written in batches so a busy session does not turn into a stream of
 * writes.
 *
 * **The entries expire.** A verdict that is older than the time to live is
 * not an answer to the command in front of the classifier now, so it is
 * dropped rather than served.
 *
 * **The disk copy is best-effort.** A failure to read or write it never
 * stops the plugin.
 */
export function createCache(limit = Number.POSITIVE_INFINITY, file?: string, threshold?: number, ttlMs?: number): SemanticCache {
  const entries = new Map<string, CacheEntry>()
  const bar = resolveSimilarityThreshold(threshold)
  const ttl = resolveTtl(ttlMs)

  const alive = (entry: CacheEntry) => entry.expiresAt === undefined || entry.expiresAt > Date.now()

  const drop = (key: string) => {
    entries.delete(key)
  }

  const load = () => {
    if (!file) return
    try {
      if (!existsSync(file)) return
      const parsed = JSON.parse(readFileSync(file, "utf8")) as StoredCache
      if (parsed?.version !== 2 || !Array.isArray(parsed.entries)) return
      const now = Date.now()
      for (const [key, entry] of parsed.entries) {
        if (entry?.expiresAt !== undefined && entry.expiresAt <= now) continue
        entries.set(key, entry)
      }
    } catch {
      // A cache that cannot be read is an empty cache.
    }
  }

  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let dirty = false

  const write = () => {
    if (!file) return
    dirty = false
    try {
      mkdirSync(path.dirname(file), { recursive: true })
      const payload: StoredCache = {
        version: 2,
        entries: [...entries.entries()],
      }
      const temporary = `${file}.${process.pid}.tmp`
      writeFileSync(temporary, JSON.stringify(payload))
      // The rename is atomic, so a reader never sees a half-written file.
      renameSync(temporary, file)
    } catch {
      // The cache is an optimization. Failing to persist it is not an error.
    }
  }

  /** The write is batched: a burst of verdicts becomes one write. */
  const save = () => {
    if (!file) return
    dirty = true
    if (saveTimer) return
    saveTimer = setTimeout(() => {
      saveTimer = undefined
      if (dirty) write()
    }, 1000)
    saveTimer.unref?.()
  }

  load()

  return {
    get(key) {
      const entry = entries.get(key)
      if (!entry) return undefined
      if (!alive(entry)) {
        drop(key)
        return undefined
      }
      // Re-insert so the most recently used entry is the last one to go.
      entries.delete(key)
      entries.set(key, entry)
      return entry
    },
    set(key, entry) {
      const stamped: CacheEntry = { ...entry, expiresAt: Date.now() + ttl }
      if (entries.has(key)) entries.delete(key)
      entries.set(key, stamped)
      while (entries.size > limit) {
        const oldest = entries.keys().next()
        if (oldest.done) break
        entries.delete(oldest.value)
      }
      save()
    },
    clear() {
      entries.clear()
      save()
    },
    forget(command, sessionID) {
      // **A command the user declined is judged again.** The entry is dropped
      // so the next attempt reaches the model with the user's new answer in
      // the transcript, instead of being answered from the old verdict.
      const target = normalize(command)
      let changed = false
      for (const [key, entry] of [...entries.entries()]) {
        if (sessionID !== undefined && entry.sessionID !== sessionID) continue
        if (normalize(entry.command) !== target) continue
        entries.delete(key)
        changed = true
      }
      if (changed) save()
    },
    findSimilar(command, context, sessionID) {
      let best: CacheEntry | undefined
      let bestScore = bar
      for (const [key, entry] of [...entries.entries()]) {
        // **An entry that expired is not an answer any more.**
        if (!alive(entry)) {
          entries.delete(key)
          continue
        }
        // **A judgment stays inside its session.** The context a command is
        // judged in is the conversation it came from, and an answer reached
        // in another session is an answer the user never gave here.
        if (entry.sessionID !== sessionID) continue
        // **Both sides have to match.** A command that is alike but sits in a
        // different context is a different judgment, because the context is
        // what the user asked for.
        const commandScore = similarity(entry.command, command)
        if (commandScore < bestScore) continue
        const contextScore = similarity(entry.context, context)
        if (contextScore < bar) continue
        // **The verbs have to match too.** Two commands that act in different
        // ways are different acts, however alike their characters are.
        const verbs = commandVerbs(command)
        const entryVerbs = commandVerbs(entry.command)
        if (verbs.join(" ") !== entryVerbs.join(" ")) continue
        if (commandScore > bestScore) {
          best = entry
          bestScore = commandScore
        }
      }
      return best
    },
    get threshold() {
      return bar
    },
    get size() {
      return entries.size
    },
  }
}
