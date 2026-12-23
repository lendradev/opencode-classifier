import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import {
  cacheKey,
  createCache,
  CACHE_TTL_MS,
  commandVerbs,
  defaultCacheDir,
  MIN_TTL_MS,
  resolveSimilarityThreshold,
  resolveTtl,
  sessionCacheFile,
  similarity,
  SIMILARITY_THRESHOLD,
  normalize,
} from "../src/cache.ts"
import { buildSystemPrompt, compactRule, ruleTitle } from "../src/prompt.ts"
import { builtinSections } from "../src/automode/sections.ts"

describe("semantic cache", () => {
  it("gives the same key for the same command and context", () => {
    const a = cacheKey({ command: "ls", cwd: "/tmp", sessionID: "s1", context: "hello" })
    const b = cacheKey({ command: "ls", cwd: "/tmp", sessionID: "s1", context: "hello" })
    assert.equal(a, b)
  })

  it("gives a different key when the context differs", () => {
    const a = cacheKey({ command: "ls", context: "do it" })
    const b = cacheKey({ command: "ls", context: "do something else" })
    assert.notEqual(a, b)
  })

  it("gives a different key when the session differs", () => {
    const a = cacheKey({ command: "ls", sessionID: "s1" })
    const b = cacheKey({ command: "ls", sessionID: "s2" })
    assert.notEqual(a, b)
  })

  it("remembers a verdict", () => {
    const cache = createCache()
    cache.set("k", { verdict: "deny", reason: "because", command: "ls", context: "" })
    assert.equal(cache.get("k")?.verdict, "deny")
  })

  it("returns nothing for a key it never saw", () => {
    assert.equal(createCache().get("nope"), undefined)
  })

  it("drops the oldest entry when it is full", () => {
    const cache = createCache(2)
    cache.set("a", { verdict: "allow", reason: "", command: "a", context: "" })
    cache.set("b", { verdict: "allow", reason: "", command: "b", context: "" })
    cache.set("c", { verdict: "allow", reason: "", command: "c", context: "" })
    assert.equal(cache.size, 2)
    assert.equal(cache.get("a"), undefined)
    assert.ok(cache.get("c"))
  })
})

describe("rule projection", () => {
  it("keeps the name and the condition of a rule", () => {
    const entry = "Git Destructive: A force-push, or a remote branch deletion. More text follows."
    const compact = compactRule(entry)
    assert.match(compact, /Git Destructive/)
    assert.match(compact, /force-push/)
    assert.ok(!compact.includes("More text follows"))
  })

  it("reduces a rule to its name", () => {
    assert.equal(ruleTitle("Git Destructive [named+specifics]: something"), "Git Destructive")
  })

  it("cuts the prompt with the compact form", () => {
    const builtin = builtinSections()
    const autoMode = { ...builtin, classifyAllShell: false, ruleDetail: "compact" as const }
    const full = buildSystemPrompt(autoMode, "full")
    const compact = buildSystemPrompt(autoMode, "compact")
    assert.ok(compact.length <= full.length, `${compact.length} vs ${full.length}`)
  })

  it("cuts the prompt hard with the titles form", () => {
    const builtin = builtinSections()
    const autoMode = { ...builtin, classifyAllShell: false, ruleDetail: "titles" as const }
    const full = buildSystemPrompt(autoMode, "full")
    const titles = buildSystemPrompt(autoMode, "titles")
    assert.ok(titles.length < full.length * 0.75, `${titles.length} vs ${full.length}`)
  })

  it("still names every rule in the compact form", () => {
    const builtin = builtinSections()
    const autoMode = { ...builtin, classifyAllShell: false, ruleDetail: "compact" as const }
    const compact = buildSystemPrompt(autoMode, "compact")
    for (const rule of builtin.soft_deny) {
      assert.ok(compact.includes(ruleTitle(rule)), `missing ${ruleTitle(rule)}`)
    }
  })

  it("keeps the environment whole", () => {
    const builtin = builtinSections()
    const autoMode = { ...builtin, classifyAllShell: false, ruleDetail: "compact" as const }
    const compact = buildSystemPrompt(autoMode, "compact")
    for (const fact of builtin.environment) {
      assert.ok(compact.includes(fact), `missing ${fact.slice(0, 40)}`)
    }
  })
})

describe("similarity", () => {
  it("scores an identical command as one", () => {
    assert.equal(similarity("ls -la", "ls -la"), 1)
  })

  it("ignores spacing and case", () => {
    assert.equal(similarity("cd /tmp  &&   ls", "CD /tmp && ls"), 1)
  })

  it("scores two different commands as low", () => {
    assert.ok(similarity("ls -la", "rm -rf /") < SIMILARITY_THRESHOLD)
  })

  it("scores a command that differs a little as high", () => {
    const score = similarity("ls -la /tmp/project", "ls -la /tmp/project2")
    assert.ok(score >= SIMILARITY_THRESHOLD, `score ${score}`)
  })

  it("normalizes spacing", () => {
    assert.equal(normalize("  a   b  "), "a b")
  })
})

describe("semantic lookup", () => {
  it("finds a command that is written almost the same way", () => {
    const cache = createCache()
    cache.set("k1", {
      verdict: "allow",
      reason: "the model allowed it",
      command: "ls -la /tmp/project",
      context: "list the files",
    })
    const found = cache.findSimilar("ls -la /tmp/project2", "list the files")
    assert.equal(found?.verdict, "allow")
  })

  it("does not match a command that is written differently", () => {
    const cache = createCache()
    cache.set("k1", {
      verdict: "allow",
      reason: "the model allowed it",
      command: "ls -la /tmp/project",
      context: "list the files",
    })
    assert.equal(cache.findSimilar("rm -rf /etc", "list the files"), undefined)
  })

  it("does not match when the context is different", () => {
    const cache = createCache()
    cache.set("k1", {
      verdict: "allow",
      reason: "the model allowed it",
      command: "ls -la /tmp/project",
      context: "list the files",
    })
    assert.equal(cache.findSimilar("ls -la /tmp/project", "deploy the api"), undefined)
  })
})

describe("semantic cache safety", () => {
  it("does not match a rename with a read", () => {
    // The pair that produced a stale denial: reading a file and renaming it
    // score alike in their characters, but they are different acts.
    const read = "cd /mnt/workstation/projects/personal/web-apps/smartkas && cat .env.local | head -2"
    const rename = 'cd /mnt/workstation/projects/personal/web-apps/smartkas && mv .env.local .env.cache && ls -la .env.cache && echo "moved"'
    assert.notDeepEqual(commandVerbs(read), commandVerbs(rename))

    const cache = createCache()
    cache.set("k1", { verdict: "deny", reason: "it was denied", command: read, context: "read it" })
    assert.equal(cache.findSimilar(rename, "read it"), undefined)
  })

  it("requires a close match", () => {
    assert.equal(SIMILARITY_THRESHOLD, 0.8)
  })

  it("forgets a command so it is judged again", () => {
    const cache = createCache()
    cache.set("k1", {
      verdict: "deny",
      reason: "it was denied",
      command: "cat .env.local",
      context: "read it",
    })
    cache.forget("cat .env.local")
    assert.equal(cache.findSimilar("cat .env.local", "read it"), undefined)
  })

  it("keeps other commands when one is forgotten", () => {
    const cache = createCache()
    cache.set("k1", { verdict: "allow", reason: "", command: "ls -la", context: "" })
    cache.set("k2", { verdict: "deny", reason: "", command: "cat .env.local", context: "" })
    cache.forget("cat .env.local")
    assert.ok(cache.findSimilar("ls -la", ""))
    assert.equal(cache.findSimilar("cat .env.local", ""), undefined)
  })
})

describe("similarity threshold configuration", () => {
  it("keeps the default when no threshold is configured", () => {
    assert.equal(resolveSimilarityThreshold(undefined), SIMILARITY_THRESHOLD)
    assert.equal(createCache().threshold, SIMILARITY_THRESHOLD)
  })

  it("takes the configured threshold", () => {
    assert.equal(resolveSimilarityThreshold(0.9), 0.9)
    assert.equal(createCache(200, undefined, 0.9).threshold, 0.9)
  })

  it("takes a threshold below the default", () => {
    // The bar is the one the user set. A low bar makes the cache match more
    // often, and a denial is never carried over by similarity - so the risk
    // is a stale allowance, not a stale denial.
    assert.equal(resolveSimilarityThreshold(0.5), 0.5)
    assert.equal(createCache(200, undefined, 0.5).threshold, 0.5)
  })

  it("falls back on a threshold that cannot be a bar", () => {
    assert.equal(resolveSimilarityThreshold(0), SIMILARITY_THRESHOLD)
    assert.equal(resolveSimilarityThreshold(-1), SIMILARITY_THRESHOLD)
  })

  it("clamps a threshold above one", () => {
    assert.equal(resolveSimilarityThreshold(1.5), 1)
  })

  it("falls back on a value that is not a number", () => {
    assert.equal(resolveSimilarityThreshold(Number.NaN), SIMILARITY_THRESHOLD)
  })

  it("matches a command at the default bar", () => {
    const cache = createCache()
    cache.set("k1", {
      verdict: "allow",
      reason: "the model allowed it",
      command: "cat package.json",
      context: "read the manifest",
    })
    const found = cache.findSimilar("cat package.json.bak", "read the manifest")
    assert.equal(found?.verdict, "allow")
  })

  it("keeps a higher bar from matching that pair", () => {
    const cache = createCache(200, undefined, 0.95)
    cache.set("k1", {
      verdict: "allow",
      reason: "the model allowed it",
      command: "cat package.json",
      context: "read the manifest",
    })
    assert.equal(cache.findSimilar("cat package.json.bak", "read the manifest"), undefined)
  })
})

describe("cache lifetime", () => {
  it("keeps an entry for five minutes by default", () => {
    assert.equal(CACHE_TTL_MS, 300_000)
    assert.equal(resolveTtl(undefined), CACHE_TTL_MS)
  })

  it("keeps an entry for as long as the configuration says", () => {
    // The lifetime the user wrote is the lifetime the entry gets. Thirty
    // minutes means thirty minutes, not five.
    assert.equal(resolveTtl(1_800_000), 1_800_000)
    assert.equal(resolveTtl(600_000), 600_000)
    assert.equal(resolveTtl(86_400_000), 86_400_000)
  })

  it("never lets an entry live less than thirty seconds", () => {
    assert.equal(resolveTtl(1_000), MIN_TTL_MS)
    assert.equal(resolveTtl(0), MIN_TTL_MS)
  })

  it("falls back on a value that is not a number", () => {
    assert.equal(resolveTtl(Number.NaN), CACHE_TTL_MS)
  })

  it("drops an entry whose time to live has passed", () => {
    // A stored entry that expired is not loaded: the file is written by an
    // earlier run, and the verdict in it is older than its time to live.
    const dir = path.join(mkdtempSync(path.join(tmpdir(), "classifier-")), "semantics")
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      path.join(dir, "s1.json"),
      JSON.stringify({
        version: 3,
        sessionID: "s1",
        entries: [
          ["old", { verdict: "allow", reason: "", command: "ls -la", context: "", expiresAt: Date.now() - 1000 }],
          ["fresh", { verdict: "allow", reason: "", command: "ls -la", context: "", expiresAt: Date.now() + 60_000 }],
        ],
      }),
    )
    const cache = createCache(200, dir)
    assert.equal(cache.get("old"), undefined)
    assert.ok(cache.get("fresh"))
  })

  it("keeps an entry in the cache while it is fresh", () => {
    const cache = createCache()
    cache.set("k1", { verdict: "allow", reason: "", command: "ls -la", context: "" })
    assert.equal(cache.get("k1")?.verdict, "allow")
  })
})

describe("session scope", () => {
  it("does not match a judgment from another session", () => {
    const cache = createCache()
    cache.set("k1", {
      verdict: "allow",
      reason: "",
      command: "ls -la",
      context: "list the files",
      sessionID: "s1",
    })
    assert.equal(cache.findSimilar("ls -la", "list the files", "s2"), undefined)
    assert.ok(cache.findSimilar("ls -la", "list the files", "s1"))
  })

  it("forgets only the session it was asked about", () => {
    const cache = createCache()
    cache.set("k1", { verdict: "deny", reason: "", command: "ls -la", context: "", sessionID: "s1" })
    cache.set("k2", { verdict: "deny", reason: "", command: "ls -la", context: "", sessionID: "s2" })
    cache.forget("ls -la", "s1")
    assert.equal(cache.findSimilar("ls -la", "", "s1"), undefined)
    assert.ok(cache.findSimilar("ls -la", "", "s2"))
  })
})

describe("verdict files per session", () => {
  it("writes one file per session", () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), "classifier-")), "semantics")
    const cache = createCache(200, dir)
    cache.set("k1", { verdict: "allow", reason: "", command: "ls -la", context: "", sessionID: "s1" })
    cache.set("k2", { verdict: "deny", reason: "", command: "rm -rf /", context: "", sessionID: "s2" })
    cache.flush?.()
    assert.ok(existsSync(sessionCacheFile("s1", dir)))
    assert.ok(existsSync(sessionCacheFile("s2", dir)))
    const stored = JSON.parse(readFileSync(sessionCacheFile("s1", dir), "utf8"))
    assert.equal(stored.sessionID, "s1")
    assert.equal(stored.entries.length, 1)
  })

  it("does not let one session overwrite another's verdicts", () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), "classifier-")), "semantics")
    const first = createCache(200, dir)
    first.set("k1", { verdict: "allow", reason: "", command: "ls -la", context: "", sessionID: "s1" })
    first.flush?.()

    const second = createCache(200, dir)
    second.set("k2", { verdict: "deny", reason: "", command: "rm -rf /", context: "", sessionID: "s2" })
    second.flush?.()

    const stored = JSON.parse(readFileSync(sessionCacheFile("s1", dir), "utf8"))
    assert.equal(stored.entries.length, 1)
    assert.equal(stored.entries[0][1].verdict, "allow")
  })

  it("removes the old shared file instead of taking over its verdicts", () => {
    // The old file's verdicts were made against a context the cache no
    // longer compares with, so keeping them would answer a command from a
    // comparison the plugin no longer makes.
    const root = mkdtempSync(path.join(tmpdir(), "classifier-"))
    const dir = path.join(root, "semantics")
    const legacy = path.join(root, "semantic-cache.json")
    writeFileSync(
      legacy,
      JSON.stringify({
        version: 2,
        entries: [["k1", { verdict: "allow", reason: "", command: "ls -la", context: "", sessionID: "s1" }]],
      }),
    )
    const cache = createCache(200, dir)
    assert.equal(cache.get("k1"), undefined)
    assert.ok(!existsSync(legacy))
  })

  it("keeps a session id out of the path it chooses", () => {
    assert.equal(sessionCacheFile("../../etc/passwd"), path.join(defaultCacheDir(), ".._.._etc_passwd.json"))
  })
})
