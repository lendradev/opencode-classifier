import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { emptyCounters, readCounters, statsFile, Stats } from "../src/stats.ts"

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "classifier-stats-"))
}

describe("counters", () => {
  it("starts at zero", () => {
    assert.deepEqual(emptyCounters(), {
      allowed: 0,
      denied: 0,
      cached: 0,
      hardDenied: 0,
      softDenied: 0,
      unavailable: 0,
    })
  })

  it("counts every verdict", () => {
    const stats = new Stats(tempDir())
    stats.record("s1", "allow")
    stats.record("s1", "deny")
    assert.deepEqual(stats.read("s1"), {
      allowed: 1,
      denied: 1,
      cached: 0,
      hardDenied: 0,
      softDenied: 1,
      unavailable: 0,
    })
  })

  it("counts a cached command as both a verdict and a hit", () => {
    const stats = new Stats(tempDir())
    stats.record("s1", "allow")
    stats.hit("s1")
    assert.deepEqual(stats.read("s1"), {
      allowed: 1,
      denied: 0,
      cached: 1,
      hardDenied: 0,
      softDenied: 0,
      unavailable: 0,
    })
  })

  it("counts a hit on its own, without a second verdict", () => {
    const stats = new Stats(tempDir())
    stats.record("s1", "allow")
    stats.hit("s1")
    stats.hit("s1")
    // One command, two presentations from the cache: one verdict, two hits.
    assert.deepEqual(stats.read("s1"), {
      allowed: 1,
      denied: 0,
      cached: 2,
      hardDenied: 0,
      softDenied: 0,
      unavailable: 0,
    })
  })

  it("counts an outage apart from a block", () => {
    // The model was never reached, so there is no verdict to count.
    const stats = new Stats(tempDir())
    stats.outage("s1")
    assert.deepEqual(stats.read("s1"), {
      allowed: 0,
      denied: 0,
      cached: 0,
      hardDenied: 0,
      softDenied: 0,
      unavailable: 1,
    })
  })

  it("keeps the sessions apart", () => {
    const stats = new Stats(tempDir())
    stats.record("s1", "allow")
    stats.record("s2", "deny")
    assert.equal(stats.read("s1").allowed, 1)
    assert.equal(stats.read("s1").denied, 0)
    assert.equal(stats.read("s2").denied, 1)
  })

  it("ignores a command with no session", () => {
    const stats = new Stats(tempDir())
    stats.record(undefined, "allow")
    assert.equal(stats.read("s1").allowed, 0)
  })

  it("writes the counters out and reads them back", () => {
    const dir = tempDir()
    const stats = new Stats(dir)
    stats.record("s1", "allow", true)
    stats.flush()
    const stored = JSON.parse(readFileSync(statsFile("s1", dir), "utf8"))
    assert.equal(stored.version, 1)
    assert.equal(stored.sessionID, "s1")
    assert.equal(stored.counters.allowed, 1)
    assert.equal(stored.counters.cached, 1)
  })

  it("writes a hit on its own", () => {
    const dir = tempDir()
    const stats = new Stats(dir)
    stats.hit("s1")
    stats.flush()
    const stored = JSON.parse(readFileSync(statsFile("s1", dir), "utf8"))
    assert.equal(stored.counters.cached, 1)
    assert.equal(stored.counters.allowed, 0)
  })

  it("reads the counters of another process from the file", () => {
    const dir = tempDir()
    const stats = new Stats(dir)
    stats.record("s1", "deny")
    stats.flush()
    assert.equal(readCounters("s1", dir).denied, 1)
    assert.deepEqual(readCounters("other", dir), emptyCounters())
  })

  it("reads zero counters from a file that is not there", () => {
    const dir = tempDir()
    assert.deepEqual(readCounters("s1", dir), emptyCounters())
  })

  it("counts a hard denial apart from a soft one", () => {
    const stats = new Stats(tempDir())
    stats.record("s1", "deny", false, true)
    stats.record("s1", "deny", false, false)
    const counters = stats.read("s1")
    assert.equal(counters.denied, 2)
    assert.equal(counters.hardDenied, 1)
    assert.equal(counters.softDenied, 1)
  })

  it("writes one file per session", () => {
    const dir = tempDir()
    const stats = new Stats(dir)
    stats.record("s1", "allow")
    stats.record("s2", "deny")
    stats.flush()
    assert.ok(existsSync(statsFile("s1", dir)))
    assert.ok(existsSync(statsFile("s2", dir)))
  })

  it("does not let one session overwrite another session's counters", () => {
    const dir = tempDir()
    const first = new Stats(dir)
    first.record("s1", "allow")
    first.flush()

    // A second process writes its own session and rewrites the directory.
    const second = new Stats(dir)
    second.record("s2", "deny")
    second.flush()

    assert.equal(readCounters("s1", dir).allowed, 1)
    assert.equal(readCounters("s2", dir).denied, 1)
  })

  it("keeps a session's own counters when it writes again", () => {
    const dir = tempDir()
    const stats = new Stats(dir)
    stats.record("s1", "allow")
    stats.flush()
    stats.record("s1", "deny")
    stats.flush()
    const stored = JSON.parse(readFileSync(statsFile("s1", dir), "utf8"))
    assert.equal(stored.counters.allowed, 1)
    assert.equal(stored.counters.denied, 1)
  })

  it("takes over the counters of the old single file and removes it", () => {
    const root = tempDir()
    const dir = path.join(root, "stats")
    const legacy = path.join(root, "stats.json")
    writeFileSync(
      legacy,
      JSON.stringify({ version: 1, sessions: { s1: { allowed: 3, denied: 1, asked: 0, cached: 2 } } }),
    )
    const stats = new Stats(dir)
    assert.equal(stats.read("s1").allowed, 3)
    assert.equal(stats.read("s1").cached, 2)
    stats.flush()
    assert.equal(readCounters("s1", dir).allowed, 3)
    assert.ok(!existsSync(legacy))
  })

  it("keeps a session id out of the path it chooses", () => {
    const file = statsFile("../../etc/passwd", "/tmp/stats")
    assert.equal(file, path.join("/tmp/stats", ".._.._etc_passwd.json"))
  })
})
