import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { MAX_CONTEXT_CHARS, trimToBudget } from "../src/context.ts"

describe("trimToBudget", () => {
  it("keeps every message that fits", () => {
    assert.deepEqual(trimToBudget(["one", "two", "three"], 100), ["one", "two", "three"])
  })

  it("drops the oldest messages first", () => {
    assert.deepEqual(trimToBudget(["one", "two", "three"], 10), ["two", "three"])
  })

  it("always keeps the newest message", () => {
    assert.deepEqual(trimToBudget(["a very long message indeed"], 5), ["a very long message indeed"])
  })

  it("handles an empty transcript", () => {
    assert.deepEqual(trimToBudget([], 100), [])
  })

  it("has a budget small enough to keep the classifier cheap", () => {
    assert.equal(MAX_CONTEXT_CHARS, 20_000)
  })

  it("keeps a transcript that fits the budget whole", () => {
    const messages = ["x".repeat(9_999), "y".repeat(9_999)]
    assert.equal(trimToBudget(messages).length, 2)
  })

  it("drops the oldest message once the budget is exceeded", () => {
    const messages = ["x".repeat(15_000), "y".repeat(10_000)]
    assert.equal(trimToBudget(messages).length, 1)
  })
})
