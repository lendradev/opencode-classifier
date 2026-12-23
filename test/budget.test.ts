import { describe, it } from "node:test"
import assert from "node:assert/strict"
import {
  fitTurns,
  MAX_TRANSCRIPT_MESSAGES,
  MAX_TRANSCRIPT_TOKENS,
  shedToFit,
  sizeOf,
  tokensOf,
} from "../src/budget.ts"

describe("context budget", () => {
  it("counts the ceiling in tokens", () => {
    // A budget written in characters is a budget in the wrong unit: ten
    // thousand characters is about two and a half thousand tokens, so the
    // ceiling reads as far smaller than the number the user set.
    assert.equal(MAX_TRANSCRIPT_TOKENS, 128_000)
    assert.equal(MAX_TRANSCRIPT_MESSAGES, 12)
  })

  it("reads a text as tokens", () => {
    assert.equal(tokensOf("abcd"), 1)
    assert.equal(tokensOf("abcde"), 2)
    assert.equal(tokensOf(""), 0)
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
    const result = shedToFit(messages, MAX_TRANSCRIPT_TOKENS * 4)
    assert.ok(sizeOf(result.messages) <= MAX_TRANSCRIPT_TOKENS * 4)
    assert.equal(result.messages.at(-1), messages.at(-1))
  })
})

describe("turn budget", () => {
  it("keeps the newest turns when the budget is tight", () => {
    const turns = Array.from({ length: 8 }, (_, index) => ({
      role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
      text: index === 7 ? "the important one" : "same text",
    }))
    // Five tokens is twenty characters - enough for the last turn only.
    const result = fitTurns(turns, 5)
    assert.ok(result.turns.length < turns.length)
    assert.equal(result.turns.at(-1)?.text, "the important one")
  })

  it("keeps a long conversation whole under the transcript ceiling", () => {
    // Twelve turns of ordinary prose is a few hundred tokens, so the
    // transcript ceiling is not what trims a normal session - the turn count
    // is, and the model sees the whole of the part that survives.
    const turns = Array.from({ length: 12 }, (_, index) => ({
      role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
      text: `turn ${index} ` + "x".repeat(200),
    }))
    const result = fitTurns(turns)
    assert.equal(result.turns.length, 12)
    assert.equal(result.withinBudget, true)
  })

  it("keeps every turn when they all fit", () => {
    const turns = [
      { role: "user" as const, text: "one" },
      { role: "assistant" as const, text: "two" },
      { role: "user" as const, text: "three" },
    ]
    assert.deepEqual(fitTurns(turns).turns, turns)
  })

  it("drops the oldest turns past the count cap", () => {
    const turns = Array.from({ length: 20 }, (_, index) => ({
      role: "user" as const,
      text: `m${index}`,
    }))
    const result = fitTurns(turns)
    assert.equal(result.turns.length, MAX_TRANSCRIPT_MESSAGES)
    assert.equal(result.turns.at(-1)?.text, "m19")
    assert.ok(!result.turns.some((turn) => turn.text === "m0"))
  })

  it("keeps a turn whose text repeats an earlier one", () => {
    const turns = [
      { role: "user" as const, text: "yes" },
      { role: "assistant" as const, text: "I will run rm -rf build" },
      { role: "user" as const, text: "yes" },
    ]
    assert.equal(fitTurns(turns).turns.length, 3)
  })
})
