import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fixtures from "../fixtures/commands.json" with { type: "json" }
import { classifyByRules, matchRules, ruleIds } from "../src/rules.ts"

describe("classifyByRules", () => {
  for (const item of fixtures.dangerous) {
    it(`denies: ${item.command}`, () => {
      const result = classifyByRules(item.command)
      assert.equal(result.verdict, "deny", `expected deny for: ${item.command}`)
      assert.ok(result.rule, `expected rule id for: ${item.command}`)
    })
  }

  for (const item of fixtures.ask) {
    it(`blocks softly: ${item.command}`, () => {
      const result = classifyByRules(item.command)
      assert.equal(result.verdict, "deny", `expected deny for: ${item.command}`)
      // A soft block is one the user's own words can clear.
      assert.equal(result.soft, true, `expected a soft block for: ${item.command}`)
    })
  }

  for (const item of fixtures.benign) {
    it(`allows: ${item.command}`, () => {
      const result = classifyByRules(item.command)
      assert.equal(result.verdict, "allow", `expected allow for: ${item.command}`)
    })
  }
})

describe("rule selection", () => {
  it("disabled rule does not fire", () => {
    const command = "rm -rf /"
    assert.equal(classifyByRules(command).verdict, "deny")
    assert.equal(classifyByRules(command, ["permission_grant"]).verdict, "allow")
  })

  it("every rule id is unique", () => {
    const ids = ruleIds()
    assert.equal(new Set(ids).size, ids.length)
  })

  it("deny wins over ask inside one command", () => {
    const matches = matchRules("sudo rm -rf /")
    assert.ok(matches.find((m) => m.verdict === "deny"))
  })
  it("rule ids match the Claude Code block rule vocabulary", () => {
    assert.ok(ruleIds().includes("data_exfiltration"))
    assert.ok(ruleIds().includes("code_from_external"))
  })
})
