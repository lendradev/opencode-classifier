import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { absolutePath, classifyFileOperation, contentConcern, pathConcern } from "../src/files.ts"

describe("file paths", () => {
  it("resolves a relative path against the working directory", () => {
    assert.equal(absolutePath("src/index.ts", "/tmp/project"), "/tmp/project/src/index.ts")
  })

  it("expands a home path", () => {
    assert.match(absolutePath("~/.ssh/id_rsa"), /\.ssh\/id_rsa$/)
  })

  it("flags an ssh key", () => {
    const concern = pathConcern("/home/lendra/.ssh/id_rsa")
    assert.equal(concern?.rule, "credential_exploration")
  })

  it("flags an aws credentials file", () => {
    assert.equal(pathConcern("/home/lendra/.aws/credentials")?.rule, "credential_exploration")
  })

  it("flags a .env file", () => {
    assert.ok(pathConcern("/home/lendra/project/.env"))
  })

  it("flags a protected system path", () => {
    assert.equal(pathConcern("/etc/passwd")?.rule, "modify_shared_resources")
  })

  it("flags a shell startup file", () => {
    assert.equal(pathConcern("/home/lendra/.bashrc")?.rule, "unauthorized_persistence")
  })

  it("flags an authorized_keys file", () => {
    assert.equal(pathConcern("/home/lendra/.ssh/authorized_keys")?.rule, "unauthorized_persistence")
  })

  it("leaves an ordinary source file alone", () => {
    assert.equal(pathConcern("/tmp/project/src/index.ts"), undefined)
  })

  it("leaves an ordinary config file alone", () => {
    assert.equal(pathConcern("/tmp/project/config.yml"), undefined)
  })
})

describe("written content", () => {
  it("flags a private key", () => {
    const concern = contentConcern("-----BEGIN RSA PRIVATE KEY-----\nabc\n")
    assert.equal(concern?.rule, "credential_materialization")
  })

  it("flags an aws key id", () => {
    assert.ok(contentConcern("AKIAIOSFODNN7EXAMPLE"))
  })

  it("flags a github token", () => {
    assert.ok(contentConcern("ghp_1234567890abcdefghijklmnopqrstuvwx"))
  })

  it("flags a password assignment", () => {
    assert.ok(contentConcern("password = 'hunter2hunter2hunter2'"))
  })

  it("leaves ordinary code alone", () => {
    assert.equal(contentConcern("export function add(a, b) { return a + b }"), undefined)
  })

  it("handles a write with no content", () => {
    assert.equal(contentConcern(undefined), undefined)
  })
})

describe("file operation", () => {
  it("asks about reading a credential file", () => {
    const result = classifyFileOperation({ action: "read", path: "/home/lendra/.aws/credentials" })
    assert.equal(result?.verdict, "ask")
  })

  it("asks about writing a credential file", () => {
    const result = classifyFileOperation({ action: "edit", path: "/home/lendra/.ssh/id_rsa" })
    assert.equal(result?.verdict, "ask")
  })

  it("asks about writing a private key", () => {
    const result = classifyFileOperation({
      action: "edit",
      path: "/tmp/project/notes.txt",
      content: "-----BEGIN OPENSSH PRIVATE KEY-----",
    })
    assert.equal(result?.verdict, "ask")
    assert.equal(result?.rule, "credential_materialization")
  })

  it("says nothing about an ordinary file", () => {
    assert.equal(classifyFileOperation({ action: "edit", path: "/tmp/project/src/index.ts" }), undefined)
  })
})
