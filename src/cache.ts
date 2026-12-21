import { createHash } from "node:crypto"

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
}

export interface SemanticCache {
  get: (key: string) => CacheEntry | undefined
  set: (key: string, entry: CacheEntry) => void
  clear: () => void
  readonly size: number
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
 * A bounded cache.
 *
 * **The bound keeps the memory small.** A long session makes many commands,
 * and the cache is only worth keeping the recent ones: the same command
 * twice in a row is the common case, and that is what the cache catches.
 */
export function createCache(limit = 200): SemanticCache {
  const entries = new Map<string, CacheEntry>()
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
    },
    clear() {
      entries.clear()
    },
    get size() {
      return entries.size
    },
  }
}
