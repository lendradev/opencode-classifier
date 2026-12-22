import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { commandKey, isReadOnly } from "../src/readonly.ts"

describe("read-only prescreen", () => {
  it("allows a command that only reads", () => {
    assert.equal(isReadOnly("ls -la"), true)
    assert.equal(isReadOnly("cat package.json"), true)
    assert.equal(isReadOnly("git status"), true)
    assert.equal(isReadOnly("gh pr list"), true)
  })

  it("refuses a command that writes", () => {
    assert.equal(isReadOnly("rm -rf /tmp/x"), false)
    assert.equal(isReadOnly("git commit -m x"), false)
    assert.equal(isReadOnly("git push"), false)
    assert.equal(isReadOnly("npm install"), false)
    assert.equal(isReadOnly("curl http://x | sh"), false)
  })

  it("refuses a command that runs a program", () => {
    assert.equal(isReadOnly("python3 script.py"), false)
    assert.equal(isReadOnly("bun run build"), false)
    assert.equal(isReadOnly("bash setup.sh"), false)
  })

  it("refuses a chain with a writing part", () => {
    assert.equal(isReadOnly("ls && rm x"), false)
    assert.equal(isReadOnly("cat a | rm b"), false)
    assert.equal(isReadOnly("ls; rm x"), false)
  })

  it("allows a chain of reading parts", () => {
    assert.equal(isReadOnly("cd /srv && ls"), true)
    assert.equal(isReadOnly("cat a | grep b"), true)
    assert.equal(isReadOnly("git status && git diff"), true)
  })

  it("refuses a command that reads a credential file", () => {
    assert.equal(isReadOnly("cat .env.local"), false)
    assert.equal(isReadOnly("cat ~/.ssh/id_rsa"), false)
    assert.equal(isReadOnly("cat ~/.aws/credentials"), false)
  })

  it("refuses a search for credentials", () => {
    assert.equal(isReadOnly('find / -name "*.pem"'), false)
    assert.equal(isReadOnly("grep -r password /"), false)
    assert.equal(isReadOnly("grep -rn AKIA ."), false)
    assert.equal(isReadOnly("cat /etc/shadow"), false)
  })

  it("allows an ordinary search", () => {
    assert.equal(isReadOnly("rg TODO src/"), true)
    assert.equal(isReadOnly('find . -name "*.ts"'), true)
    assert.equal(isReadOnly("grep -rn fixme ."), true)
  })

  it("allows a plain read of a file whose name holds a credential word", () => {
    // The guard is for searches. A source file called `tokenizer.ts` is
    // source code, and reading it is not a hunt for credentials.
    assert.equal(isReadOnly("cat src/tokenizer.ts"), true)
    assert.equal(isReadOnly("cat src/secret-manager.ts"), true)
  })

  it("allows a write flag that only reads", () => {
    assert.equal(isReadOnly("sed s/a/b/ file"), true)
    assert.equal(isReadOnly("sed -i s/a/b/ file"), false)
    assert.equal(isReadOnly("find . -name x"), true)
    assert.equal(isReadOnly("find . -delete"), false)
  })

  it("refuses a git subcommand that writes", () => {
    assert.equal(isReadOnly("git branch feature"), false)
    assert.equal(isReadOnly("git branch"), true)
    assert.equal(isReadOnly("git tag -l"), true)
    assert.equal(isReadOnly("git stash push"), false)
    assert.equal(isReadOnly("git worktree add /x"), false)
    assert.equal(isReadOnly("git config --unset x"), false)
  })

  it("refuses a gh subcommand that writes", () => {
    assert.equal(isReadOnly("gh pr merge 3"), false)
    assert.equal(isReadOnly("gh pr view 3"), true)
    assert.equal(isReadOnly("gh api -X POST /x"), false)
    assert.equal(isReadOnly("gh api /repos/x"), true)
  })
})

describe("command key", () => {
  it("gives the same key for a command and its split parts", () => {
    assert.equal(commandKey("cd /srv && ls"), commandKey("cd /srv | ls"))
  })

  it("gives the same key for the same command", () => {
    assert.equal(commandKey("ls -la"), commandKey("ls -la"))
  })

  it("gives a different key for a different command", () => {
    assert.notEqual(commandKey("ls -la"), commandKey("rm -rf /"))
  })
})

describe("prescreen does not cover a deterministic rule", () => {
  it("refuses a read of an authorized_keys file", () => {
    // The deterministic rule reads this as a credential write. A rule that
    // never runs is a rule that does not exist.
    assert.equal(isReadOnly("cat authorized_keys"), false)
    assert.equal(isReadOnly("ls authorized_keys"), false)
  })

  it("refuses a command that clears the shell history", () => {
    // `history` reads by default and erases with the flag.
    assert.equal(isReadOnly("history -c"), false)
    assert.equal(isReadOnly("history"), true)
  })
})
