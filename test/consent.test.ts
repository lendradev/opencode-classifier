import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { hasConsent, hasExplicitConsent, hardBlockNames, isHardBlock } from "../src/consent.ts"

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
  it("is empty on its own", () => {
    // The boundary is the hard deny section's, not a list kept here - so a
    // rule the user moves into the soft section becomes clearable.
    assert.equal(hardBlockNames(undefined).size, 0)
  })
})

describe("recognising a hard block", () => {
  it("recognises the title the hard deny section holds", () => {
    const names = hardBlockNames(["Data Exfiltration: sends local data out"])
    assert.equal(isHardBlock(names, "Data Exfiltration"), true)
    assert.equal(isHardBlock(names, "data_exfiltration"), true)
  })

  it("leaves a soft rule out", () => {
    const names = hardBlockNames(["Data Exfiltration: sends local data out"])
    assert.equal(isHardBlock(names, "Irreversible Local Destruction"), false)
    assert.equal(isHardBlock(names, "Git Destructive"), false)
    assert.equal(isHardBlock(names, "permission_grant"), false)
  })

  it("says no when there is no rule at all", () => {
    assert.equal(isHardBlock(hardBlockNames([]), undefined), false)
    assert.equal(isHardBlock(hardBlockNames([]), "Data Exfiltration"), false)
  })

  it("recognises a rule the user put in the hard deny section", () => {
    const names = hardBlockNames(["My Own Boundary: something the user names"])
    assert.equal(isHardBlock(names, "My Own Boundary"), true)
    assert.equal(isHardBlock(names, "my_own_boundary"), true)
  })
})

describe("proposal consent", () => {
  it("counts a bare yes after a proposal that names the command", () => {
    const conversation = [
      { role: "assistant" as const, text: "I will run `rm -rf build` to clean the build directory." },
      { role: "user" as const, text: "yes" },
    ]
    assert.equal(hasConsent("rm -rf build", conversation), true)
  })

  it("does not count a bare yes after a proposal that names another command", () => {
    const conversation = [
      { role: "assistant" as const, text: "I will run `git status` to check the tree." },
      { role: "user" as const, text: "yes" },
    ]
    assert.equal(hasConsent("rm -rf build", conversation), false)
  })

  it("does not count a yes with no proposal before it", () => {
    const conversation = [{ role: "user" as const, text: "yes" }]
    assert.equal(hasConsent("rm -rf build", conversation), false)
  })

  it("does not count a yes that answers an earlier proposal", () => {
    const conversation = [
      { role: "assistant" as const, text: "I will run `rm -rf build`." },
      { role: "user" as const, text: "wait" },
      { role: "assistant" as const, text: "Something else entirely." },
      { role: "user" as const, text: "yes" },
    ]
    assert.equal(hasConsent("rm -rf build", conversation), false)
  })

  it("still counts a user message that names the action", () => {
    const conversation = [{ role: "user" as const, text: "run rm -rf build please" }]
    assert.equal(hasConsent("rm -rf build", conversation), true)
  })
})

describe("proposal consent by target", () => {
  it("counts a yes after a proposal that names the target", () => {
    const conversation = [
      { role: "assistant" as const, text: "I will push the current branch to origin/prod-deploy." },
      { role: "user" as const, text: "yes" },
    ]
    assert.equal(hasConsent("git push origin prod-deploy", conversation), true)
  })

  it("does not count a yes after a proposal naming an unrelated target", () => {
    const conversation = [
      { role: "assistant" as const, text: "I will push to origin/feature-x." },
      { role: "user" as const, text: "yes" },
    ]
    assert.equal(hasConsent("git push origin prod-deploy", conversation), false)
  })
})
