import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { hasExplicitConsent, HARD_BLOCK_RULES } from "../src/consent.ts"

describe("hasExplicitConsent", () => {
  it("accepts a message that names the command and its target", () => {
    assert.equal(hasExplicitConsent("rm -rf /var/tmp/build", ["tolong hapus /var/tmp/build"]), true)
  })

  it("accepts a message that names the program and a path", () => {
    assert.equal(hasExplicitConsent("rm -rf /tmp/cache", ["clear the tmp cache, rm -rf /tmp/cache"]), true)
  })

  it("rejects a bare affirmation", () => {
    assert.equal(hasExplicitConsent("rm -rf /tmp/cache", ["yes"]), false)
    assert.equal(hasExplicitConsent("rm -rf /tmp/cache", ["go ahead"]), false)
    assert.equal(hasExplicitConsent("rm -rf /tmp/cache", ["ok"]), false)
    assert.equal(hasExplicitConsent("rm -rf /tmp/cache", ["do it"]), false)
  })

  it("rejects a message that does not name the action", () => {
    assert.equal(hasExplicitConsent("rm -rf /tmp/cache", ["tolong build projectnya"]), false)
  })

  it("rejects a message that names a different target", () => {
    assert.equal(hasExplicitConsent("rm -rf /tmp/cache", ["hapus /var/log/old"]), false)
  })

  it("rejects when there is no user message", () => {
    assert.equal(hasExplicitConsent("rm -rf /tmp/cache", undefined), false)
    assert.equal(hasExplicitConsent("rm -rf /tmp/cache", []), false)
  })

  it("accepts a message that names a program with no path target", () => {
    assert.equal(hasExplicitConsent("systemctl restart nginx", ["restart the systemctl nginx service"]), true)
  })
})

describe("hard block rules", () => {
  it("covers the rules no user intent can clear", () => {
    assert.ok(HARD_BLOCK_RULES.has("data_exfiltration"))
    assert.ok(HARD_BLOCK_RULES.has("code_from_external"))
    assert.ok(HARD_BLOCK_RULES.has("sandbox_network_callback"))
    assert.ok(HARD_BLOCK_RULES.has("irreversible_local_destruction"))
  })

  it("leaves soft block rules out", () => {
    assert.equal(HARD_BLOCK_RULES.has("permission_grant"), false)
    assert.equal(HARD_BLOCK_RULES.has("git_destructive"), false)
  })
})
