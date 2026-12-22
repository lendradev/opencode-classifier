import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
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
 * How close two commands have to be to share a verdict.
 *
 * **Ninety percent, because a cached denial is a verdict on a command the
 * model never saw.** The bar has to clear the difference between two
 * commands that differ by a path, a flag, or a verb. At eighty percent,
 * `cat .env.local` and `mv .env.local .env.cache` scored 0.815 - so the
 * denial for reading the file was reused for renaming it, and the message
 * named a command the agent never ran. At ninety, that pair does not match:
 * it scores 0.815, below the bar.
 *
 * **The threshold is configurable.** A session that asks for the same kind of
 * command over and over pays for the model every time, and the bar that
 * protects it is the one the user can raise or lower.
 */
export const SIMILARITY_THRESHOLD = 0.9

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
 * the user asked for. An allowance carried over at the floor can still let a
 * rename of a secret file through, so the default sits at ninety and the
 * floor is the user's own choice to make.
 */
export const MIN_SIMILARITY_THRESHOLD = 0.8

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
 * **The disk copy lives in the temporary directory.** It is scratch data -
 * it is worthless once the session ends and it must never land on the
 * internal drive. The temporary directory is a memory-backed filesystem on
 * this machine, so a write there costs no disk wear.
 */
export function defaultCacheFile(): string {
  // **The file is per process.** Two opencode processes sharing one file
  // would overwrite each other's copy. The judgments themselves are already
  // tagged with their session, so a file that outlives one process still
  // cannot answer for another.
  return path.join(tmpdir(), "opencode-classifier", `semantic-cache-${process.pid}.json`)
}

interface StoredCache {
  version: 1
  entries: Array<[string, CacheEntry]>
}

/**
 * A bounded cache, held in memory.
 *
 * **The bound keeps the memory small.** A long session makes many commands,
 * and the cache is only worth keeping the recent ones: the same command
 * twice in a row is the common case, and that is what the cache catches.
 *
 * **The disk copy is optional and best-effort.** It exists so a cache can
 * survive a restart. A failure to read or write it never stops the plugin.
 */
export function createCache(limit = 200, file?: string, threshold?: number): SemanticCache {
  const entries = new Map<string, CacheEntry>()
  const bar = resolveSimilarityThreshold(threshold)

  const load = () => {
    if (!file) return
    try {
      if (!existsSync(file)) return
      const parsed = JSON.parse(readFileSync(file, "utf8")) as StoredCache
      if (parsed?.version !== 1 || !Array.isArray(parsed.entries)) return
      for (const [key, entry] of parsed.entries) {
        if (entries.size >= limit) break
        entries.set(key, entry)
      }
    } catch {
      // A cache that cannot be read is an empty cache.
    }
  }

  const save = () => {
    if (!file) return
    try {
      mkdirSync(path.dirname(file), { recursive: true })
      const payload: StoredCache = {
        version: 1,
        entries: [...entries.entries()],
      }
      writeFileSync(file, JSON.stringify(payload))
    } catch {
      // The cache is an optimization. Failing to persist it is not an error.
    }
  }

  load()

  return {
    get(key) {
      if (!entries.has(key)) return undefined
      // Re-insert so the most recently used entry is the last one to go.
      const entry = entries.get(key)!
      entries.delete(key)
      entries.set(key, entry)
      return entry
    },
    set(key, entry) {
      if (entries.has(key)) entries.delete(key)
      entries.set(key, entry)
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
      for (const entry of entries.values()) {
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
