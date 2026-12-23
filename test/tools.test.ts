import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { describeToolCall } from "../src/tools.ts"

describe("describing a tool call", () => {
  it("describes a read", () => {
    const action = describeToolCall("read", { path: "/tmp/project/src/index.ts" })
    assert.match(action?.description ?? "", /read the file \/tmp\/project\/src\/index\.ts/)
  })

  it("describes a write without its content", () => {
    const action = describeToolCall("write", { path: "/tmp/project/notes.txt", content: "hello" })
    assert.match(action?.description ?? "", /write the file \/tmp\/project\/notes\.txt/)
    // The classifier is not sent the material it is asked to judge.
    assert.doesNotMatch(action?.description ?? "", /hello/)
  })

  it("describes an edit without what it replaces", () => {
    const action = describeToolCall("edit", {
      path: "/tmp/project/a.ts",
      oldString: "const a = 1",
      newString: "const a = 2",
    })
    assert.match(action?.description ?? "", /edit the file \/tmp\/project\/a\.ts/)
    assert.doesNotMatch(action?.description ?? "", /const a = 1/)
    assert.doesNotMatch(action?.description ?? "", /const a = 2/)
  })

  it("describes a grep and a glob", () => {
    assert.match(describeToolCall("grep", { pattern: "TODO" })?.description ?? "", /search for TODO/)
    assert.match(describeToolCall("glob", { pattern: "**/*.ts" })?.description ?? "", /list the files matching/)
  })

  it("describes a fetch and a search", () => {
    assert.match(describeToolCall("webfetch", { url: "https://x.io" })?.description ?? "", /fetch the url/)
    assert.match(describeToolCall("websearch", { query: "opencode plugin" })?.description ?? "", /search the web/)
  })

  it("says nothing about a tool that changes nothing", () => {
    assert.equal(describeToolCall("todowrite", { content: "a list" }), undefined)
    assert.equal(describeToolCall("question", { question: "which one?" }), undefined)
  })

  it("says nothing when the tool has no target", () => {
    assert.equal(describeToolCall("read", {}), undefined)
    assert.equal(describeToolCall("webfetch", {}), undefined)
  })
})
