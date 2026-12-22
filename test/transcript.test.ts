import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { collectTurns, renderTurns } from "../src/transcript.ts"

describe("collectTurns", () => {
  it("takes a user turn that carries text directly", () => {
    const turns = collectTurns([{ type: "user", text: "fix the build" }])
    assert.deepEqual(turns, [{ role: "user", text: "fix the build" }])
  })

  it("takes a user turn that carries content parts", () => {
    const turns = collectTurns([{ type: "user", content: [{ type: "text", text: "fix it" }] }])
    assert.deepEqual(turns, [{ role: "user", text: "fix it" }])
  })

  it("takes the agent's prose as a proposal", () => {
    const turns = collectTurns([{ type: "assistant", content: [{ type: "text", text: "I will run ls" }] }])
    assert.deepEqual(turns, [{ role: "assistant", text: "I will run ls" }])
  })

  it("skips a tool turn", () => {
    const turns = collectTurns([{ type: "tool", text: "output of a command" }])
    assert.deepEqual(turns, [])
  })

  it("skips a system turn", () => {
    const turns = collectTurns([{ type: "system", text: "you are an agent" }])
    assert.deepEqual(turns, [])
  })

  it("skips a user turn with no text", () => {
    const turns = collectTurns([{ type: "user", text: "   " }])
    assert.deepEqual(turns, [])
  })

  it("returns nothing for a context that is not a list", () => {
    assert.deepEqual(collectTurns(undefined), [])
    assert.deepEqual(collectTurns({}), [])
  })

  it("keeps the order of the turns", () => {
    const turns = collectTurns([
      { type: "user", text: "one" },
      { type: "assistant", text: "two" },
      { type: "user", text: "three" },
    ])
    assert.deepEqual(
      turns.map((turn) => turn.role),
      ["user", "assistant", "user"],
    )
  })
})

describe("renderTurns", () => {
  it("labels each turn with its role", () => {
    const rendered = renderTurns([
      { role: "user", text: "first" },
      { role: "assistant", text: "second" },
    ])
    assert.match(rendered, /\[user 1\]/)
    assert.match(rendered, /\[assistant 2\]/)
  })

  it("says so when there is nothing", () => {
    assert.match(renderTurns([]), /no messages/)
  })
})
