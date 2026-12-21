import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { fitTranscript, MAX_CLASSIFIER_CONTEXT_CHARS, MAX_TRANSCRIPT_CHARS, shedToFit, sizeOf } from "../src/budget.ts"

describe("context budget", () => {
  it("uses the reference implementation's ceiling", () => {
    assert.equal(MAX_CLASSIFIER_CONTEXT_CHARS, 256_000)
  })

  it("keeps a transcript that fits", () => {
    const messages = ["one", "two", "three"]
    const result = shedToFit(messages, 100)
    assert.deepEqual(result.messages, messages)
    assert.equal(result.shed, 0)
    assert.equal(result.withinBudget, true)
  })

  it("sheds history when the transcript is too big", () => {
    const messages = Array.from({ length: 20 }, (_, index) => `message ${index} ${"x".repeat(100)}`)
    const result = shedToFit(messages, 500)
    assert.ok(sizeOf(result.messages) <= 500)
    assert.ok(result.shed > 0)
    assert.equal(result.withinBudget, false)
  })

  it("keeps the newest message when nothing fits", () => {
    const messages = ["a".repeat(1000), "b".repeat(1000)]
    const result = shedToFit(messages, 10)
    assert.deepEqual(result.messages, ["b".repeat(1000)])
  })

  it("keeps the newest messages, not the oldest", () => {
    const messages = Array.from({ length: 10 }, (_, index) => `m${index}`)
    const result = shedToFit(messages, 20)
    assert.equal(result.messages.at(-1), "m9")
    assert.ok(!result.messages.includes("m0"))
  })

  it("halves the history instead of cutting to size", () => {
    const messages = Array.from({ length: 8 }, (_, index) => `m${index}`)
    // A budget that fits 4 messages exactly: halving from 8 lands on 4.
    const result = shedToFit(messages, 4 * ("m0".length + 1))
    assert.equal(result.messages.length, 4)
  })

  it("always keeps the newest message, whatever the budget", () => {
    for (const budget of [30, 20, 10, 3, 1]) {
      const messages = Array.from({ length: 10 }, (_, index) => `m${index}`)
      const result = shedToFit(messages, budget)
      assert.equal(result.messages.at(-1), "m9", `budget ${budget}`)
    }
  })

  it("fits the transcript to its own ceiling", () => {
    const messages = Array.from({ length: 100 }, (_, index) => `m${index} ${"y".repeat(2000)}`)
    const result = fitTranscript(messages)
    assert.ok(sizeOf(result.messages) <= MAX_TRANSCRIPT_CHARS)
    assert.equal(result.messages.at(-1), messages.at(-1))
  })
})
