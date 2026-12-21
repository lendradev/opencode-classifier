import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { cacheKey, createCache } from "../src/cache.ts"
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
    cache.set("k", { verdict: "deny", reason: "because" })
    assert.equal(cache.get("k")?.verdict, "deny")
  })

  it("returns nothing for a key it never saw", () => {
    assert.equal(createCache().get("nope"), undefined)
  })

  it("drops the oldest entry when it is full", () => {
    const cache = createCache(2)
    cache.set("a", { verdict: "allow", reason: "" })
    cache.set("b", { verdict: "allow", reason: "" })
    cache.set("c", { verdict: "allow", reason: "" })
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
