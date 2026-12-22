import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { emptyCounters, readCounters, Stats } from "../src/stats.ts"

describe("counters", () => {
  it("starts at zero", () => {
    assert.deepEqual(emptyCounters(), { allowed: 0, denied: 0, asked: 0, cached: 0 })
  })

  it("counts every verdict", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "classifier-stats-")), "stats.json")
    const stats = new Stats(file)
    stats.record("s1", "allow")
    stats.record("s1", "deny")
    stats.record("s1", "ask")
    assert.deepEqual(stats.read("s1"), { allowed: 1, denied: 1, asked: 1, cached: 0 })
  })

  it("counts a cached command as both a verdict and a hit", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "classifier-stats-")), "stats.json")
    const stats = new Stats(file)
    stats.record("s1", "allow")
    stats.hit("s1")
    assert.deepEqual(stats.read("s1"), { allowed: 1, denied: 0, asked: 0, cached: 1 })
  })

  it("counts a hit on its own, without a second verdict", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "classifier-stats-")), "stats.json")
    const stats = new Stats(file)
    stats.record("s1", "allow")
    stats.hit("s1")
    stats.hit("s1")
    // One command, two presentations from the cache: one verdict, two hits.
    assert.deepEqual(stats.read("s1"), { allowed: 1, denied: 0, asked: 0, cached: 2 })
  })

  it("keeps the sessions apart", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "classifier-stats-")), "stats.json")
    const stats = new Stats(file)
    stats.record("s1", "allow")
    stats.record("s2", "deny")
    assert.equal(stats.read("s1").allowed, 1)
    assert.equal(stats.read("s1").denied, 0)
    assert.equal(stats.read("s2").denied, 1)
  })

  it("ignores a command with no session", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "classifier-stats-")), "stats.json")
    const stats = new Stats(file)
    stats.record(undefined, "allow")
    assert.equal(stats.read("s1").allowed, 0)
  })

  it("writes the counters out and reads them back", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "classifier-stats-")), "stats.json")
    const stats = new Stats(file)
    stats.record("s1", "allow", true)
    stats.flush()
    const stored = JSON.parse(readFileSync(file, "utf8"))
    assert.equal(stored.version, 1)
    assert.equal(stored.sessions.s1.allowed, 1)
    assert.equal(stored.sessions.s1.cached, 1)
  })

  it("writes a hit on its own", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "classifier-stats-")), "stats.json")
    const stats = new Stats(file)
    stats.hit("s1")
    stats.flush()
    const stored = JSON.parse(readFileSync(file, "utf8"))
    assert.equal(stored.sessions.s1.cached, 1)
    assert.equal(stored.sessions.s1.allowed, 0)
  })

  it("reads the counters of another process from the file", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "classifier-stats-")), "stats.json")
    const stats = new Stats(file)
    stats.record("s1", "deny")
    stats.flush()
    assert.equal(readCounters("s1", file).denied, 1)
    assert.deepEqual(readCounters("other", file), emptyCounters())
  })

  it("reads zero counters from a file that is not there", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "classifier-stats-")), "missing.json")
    assert.deepEqual(readCounters("s1", file), emptyCounters())
  })
})
