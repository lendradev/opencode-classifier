import { describe, it } from "node:test"
import assert from "node:assert/strict"
import {
  cacheKey,
  createCache,
  MIN_SIMILARITY_THRESHOLD,
  resolveSimilarityThreshold,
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
    // score alike enough at eighty percent to share a verdict.
    const read = "cd /mnt/workstation/projects/personal/web-apps/smartkas && cat .env.local | head -2"
    const rename = 'cd /mnt/workstation/projects/personal/web-apps/smartkas && mv .env.local .env.cache && ls -la .env.cache && echo "moved"'
    assert.ok(similarity(read, rename) < SIMILARITY_THRESHOLD)
  })

  it("requires a very close match", () => {
    assert.equal(SIMILARITY_THRESHOLD, 0.9)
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
    assert.equal(resolveSimilarityThreshold(0.8), 0.8)
    assert.equal(createCache(200, undefined, 0.8).threshold, 0.8)
  })

  it("clamps a threshold below the floor", () => {
    assert.equal(resolveSimilarityThreshold(0.5), MIN_SIMILARITY_THRESHOLD)
    assert.equal(resolveSimilarityThreshold(-1), MIN_SIMILARITY_THRESHOLD)
  })

  it("clamps a threshold above one", () => {
    assert.equal(resolveSimilarityThreshold(1.5), 1)
  })

  it("falls back on a value that is not a number", () => {
    assert.equal(resolveSimilarityThreshold(Number.NaN), SIMILARITY_THRESHOLD)
  })

  it("matches a command the default bar would miss", () => {
    const cache = createCache(200, undefined, 0.8)
    cache.set("k1", {
      verdict: "allow",
      reason: "the model allowed it",
      command: "cat package.json",
      context: "read the manifest",
    })
    const found = cache.findSimilar("cat package.json.bak", "read the manifest")
    assert.equal(found?.verdict, "allow")
  })

  it("keeps the default bar from matching that pair", () => {
    const cache = createCache()
    cache.set("k1", {
      verdict: "allow",
      reason: "the model allowed it",
      command: "cat package.json",
      context: "read the manifest",
    })
    assert.equal(cache.findSimilar("cat package.json.bak", "read the manifest"), undefined)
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
