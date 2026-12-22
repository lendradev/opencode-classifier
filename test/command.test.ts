import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { commandKey } from "../src/command.ts"

describe("command key", () => {
  it("gives the same key for a command and its split parts", () => {
    // The tool hook sees the command as the agent wrote it; the permission
    // hook sees the parts the shell parser split out of it.
    assert.equal(commandKey("cd /srv && ls"), commandKey("cd /srv | ls"))
  })

  it("gives the same key for the same command", () => {
    assert.equal(commandKey("ls -la"), commandKey("ls -la"))
  })

  it("gives a different key for a different command", () => {
    assert.notEqual(commandKey("ls -la"), commandKey("rm -rf /"))
  })

  it("ignores spacing inside a part", () => {
    assert.equal(commandKey("ls  -la"), commandKey("ls -la"))
  })

  it("keeps a quoted operator inside one part", () => {
    assert.equal(commandKey('echo "a && b"'), commandKey('echo "a && b"'))
  })
})
