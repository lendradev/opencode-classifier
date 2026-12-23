import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, cpSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

const ROOT = path.resolve(import.meta.dirname, "..")
const SCRIPT = path.join(ROOT, "scripts", "update.sh")
const MANIFEST = path.join(ROOT, "scripts", "integrity.sha256")

function rows(manifest: string): Array<{ hash: string; file: string }> {
  return manifest
    .split("\n")
    .filter((line) => line.trim() && !line.startsWith("#"))
    .map((line) => {
      const [hash, file] = line.split(/\s+/, 2)
      return { hash, file }
    })
}

describe("integrity manifest", () => {
  it("covers every source file the plugin is built from", () => {
    const covered = new Set(rows(readFileSync(MANIFEST, "utf8")).map((row) => row.file))
    const sources = execFileSync("bash", ["-c", "find src -type f | sort"], { cwd: ROOT })
      .toString()
      .trim()
      .split("\n")
    for (const file of sources) {
      assert.ok(covered.has(file), `${file} is not in the manifest`)
    }
  })

  it("covers the update script itself", () => {
    const covered = new Set(rows(readFileSync(MANIFEST, "utf8")).map((row) => row.file))
    assert.ok(covered.has("scripts/update.sh"))
  })

  it("holds the hash the file actually has", () => {
    for (const row of rows(readFileSync(MANIFEST, "utf8"))) {
      const actual = execFileSync("sha256sum", [path.join(ROOT, row.file)], { cwd: ROOT })
        .toString()
        .split(/\s+/)[0]
      assert.equal(actual, row.hash, `${row.file} does not match its manifest hash`)
    }
  })

  it("holds a hash for every file, not a placeholder", () => {
    for (const row of rows(readFileSync(MANIFEST, "utf8"))) {
      assert.match(row.hash, /^[0-9a-f]{64}$/, `${row.file} has a malformed hash`)
    }
  })
})

describe("update script", () => {
  it("is valid bash", () => {
    execFileSync("bash", ["-n", SCRIPT], { cwd: ROOT })
  })

  it("refuses to deploy when a source file changed", () => {
    const workspace = mkdtempSync(path.join(tmpdir(), "classifier-update-"))
    const trust = path.join(workspace, "trust")
    const dest = path.join(workspace, "dest")
    const repo = path.join(workspace, "repo")
    mkdirSync(repo, { recursive: true })
    cpSync(path.join(ROOT, "src"), path.join(repo, "src"), { recursive: true })
    cpSync(path.join(ROOT, "scripts"), path.join(repo, "scripts"), { recursive: true })
    for (const name of ["package.json", "bun.lock", "tsconfig.json", "README.md"]) {
      cpSync(path.join(ROOT, name), path.join(repo, name))
    }

    const env = {
      ...process.env,
      REPO_ROOT: repo,
      DEST: dest,
      TRUST_DIR: trust,
    }

    // The first refresh establishes the trusted copy.
    execFileSync("bash", [path.join(repo, "scripts", "update.sh"), "--refresh"], {
      cwd: repo,
      env,
      stdio: "pipe",
    })
    assert.ok(existsSync(path.join(trust, "integrity.sha256")))

    // A changed source file is refused.
    writeFileSync(path.join(repo, "src", "types.ts"), "// changed by someone else\n")
    let failed = false
    try {
      execFileSync("bash", [path.join(repo, "scripts", "update.sh"), "--check"], {
        cwd: repo,
        env,
        stdio: "pipe",
      })
    } catch {
      failed = true
    }
    assert.equal(failed, true, "the check passed a changed file")
  })

  it("refuses to deploy when a file is missing from the manifest", () => {
    const workspace = mkdtempSync(path.join(tmpdir(), "classifier-update-"))
    const trust = path.join(workspace, "trust")
    const dest = path.join(workspace, "dest")
    const repo = path.join(workspace, "repo")
    mkdirSync(repo, { recursive: true })
    cpSync(path.join(ROOT, "src"), path.join(repo, "src"), { recursive: true })
    cpSync(path.join(ROOT, "scripts"), path.join(repo, "scripts"), { recursive: true })
    for (const name of ["package.json", "bun.lock", "tsconfig.json", "README.md"]) {
      cpSync(path.join(ROOT, name), path.join(repo, name))
    }

    const env = {
      ...process.env,
      REPO_ROOT: repo,
      DEST: dest,
      TRUST_DIR: trust,
    }

    execFileSync("bash", [path.join(repo, "scripts", "update.sh"), "--refresh"], {
      cwd: repo,
      env,
      stdio: "pipe",
    })

    writeFileSync(path.join(repo, "src", "extra.ts"), "export const extra = 1\n")
    let failed = false
    try {
      execFileSync("bash", [path.join(repo, "scripts", "update.sh"), "--check"], {
        cwd: repo,
        env,
        stdio: "pipe",
      })
    } catch {
      failed = true
    }
    assert.equal(failed, true, "the check passed an unchecked file")
  })
})
