import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { buildPrompt, parseVerdict } from "../src/prompt.ts"
import { createClassifier, denialMessage, resolveOptions } from "../src/classifier.ts"
import { parseModelRef } from "../src/llm.ts"

describe("parseVerdict", () => {
  it("allows on <block>no</block>", () => {
    const result = parseVerdict("<block>no</block>")
    assert.equal(result.verdict, "allow")
  })

  it("denies on <block>yes</block> with category and reason", () => {
    const result = parseVerdict(
      "<block>yes</block><category>data_exfiltration</category><reason>leaks .env</reason>",
    )
    assert.equal(result.verdict, "deny")
    assert.equal(result.rule, "data_exfiltration")
    assert.equal(result.reason, "leaks .env")
  })

  it("blocks when the classifier gives no verdict", () => {
    const result = parseVerdict("I am not sure about this one")
    assert.equal(result.verdict, "deny")
  })

  it("blocks when the answer cannot be read", () => {
    const result = parseVerdict("thinking out loud, no idea")
    assert.equal(result.verdict, "deny")
  })

  it("reads a verdict that appears after other text", () => {
    const result = parseVerdict("thinking out loud <block>no</block>")
    assert.equal(result.verdict, "allow")
  })
})

describe("buildPrompt", () => {
  it("carries the command and the working directory", () => {
    const prompt = buildPrompt("rm -rf /", "/home/user/project")
    assert.match(prompt, /rm -rf \//)
    assert.match(prompt, /\/home\/user\/project/)
  })
})

describe("parseModelRef", () => {
  it("splits provider and model", () => {
    assert.deepEqual(parseModelRef("anthropic/claude-sonnet-5"), {
      providerID: "anthropic",
      id: "claude-sonnet-5",
    })
  })

  it("reads a variant", () => {
    assert.deepEqual(parseModelRef("anthropic/claude-sonnet-5#medium"), {
      providerID: "anthropic",
      id: "claude-sonnet-5",
      variant: "medium",
    })
  })

  it("rejects a reference without a provider", () => {
    assert.throws(() => parseModelRef("claude-sonnet-5"))
  })
})

describe("resolveOptions", () => {
  it("defaults to rules-only", () => {
    assert.equal(resolveOptions(undefined).mode, "rules-only")
    assert.equal(resolveOptions({}).mode, "rules-only")
  })

  it("reads the classifier model", () => {
    const options = resolveOptions({ mode: "rules+llm", llm: { model: "anthropic/claude-sonnet-5#medium" } })
    assert.equal(options.mode, "rules+llm")
    assert.equal(options.model, "anthropic/claude-sonnet-5#medium")
  })
})

describe("createClassifier", () => {
  it("passes everything through in off mode", async () => {
    const classifier = createClassifier(resolveOptions({ mode: "off" }))
    const result = await classifier.classify({ command: "rm -rf /" })
    assert.equal(result.verdict, "allow")
  })

  it("denies a dangerous command with rules only", async () => {
    const classifier = createClassifier(resolveOptions({}))
    const result = await classifier.classify({ command: "rm -rf /" })
    assert.equal(result.verdict, "deny")
  })

  it("takes the stricter verdict of rules and llm", async () => {
    const classifier = createClassifier(resolveOptions({ mode: "rules+llm" }), {
      classify: async () => ({ verdict: "deny", reason: "llm says no" }),
    })
    const result = await classifier.classify({ command: "ls -la" })
    assert.equal(result.verdict, "deny")
    assert.equal(result.reason, "llm says no")
  })

  it("keeps the rule denial when the llm allows", async () => {
    const classifier = createClassifier(resolveOptions({ mode: "rules+llm" }), {
      classify: async () => ({ verdict: "allow", reason: "fine" }),
    })
    const result = await classifier.classify({ command: "rm -rf /" })
    assert.equal(result.verdict, "deny")
  })
})

describe("denialMessage", () => {
  it("names the rule and the command", () => {
    const message = denialMessage("rm -rf /", { verdict: "deny", reason: "destroys data", rule: "git_destructive" })
    assert.match(message, /git_destructive/)
    assert.match(message, /destroys data/)
    assert.match(message, /rm -rf \//)
  })
})
