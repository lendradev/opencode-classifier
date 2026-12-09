import { describe, it } from "node:test"
import assert from "node:assert/strict"
import plugin from "../src/index.ts"

interface Hooks {
  tool: Array<(event: any) => Promise<void> | void>
  permission: Array<(event: any) => Promise<void> | void>
}

async function setup(options: Record<string, any> = {}) {
  const hooks: Hooks = { tool: [], permission: [] }
  const ctx = {
    options,
    tool: {
      hook: async (name: string, callback: (event: any) => Promise<void> | void) => {
        assert.equal(name, "execute.before")
        hooks.tool.push(callback)
      },
    },
    permission: {
      hook: async (name: string, callback: (event: any) => Promise<void> | void) => {
        assert.equal(name, "evaluate")
        hooks.permission.push(callback)
      },
    },
    experimental: {
      generate: {
        text: async () => ({ text: "<block>no</block>" }),
      },
    },
  }
  await plugin.setup(ctx as never)
  return hooks
}

async function runTool(hooks: Hooks, tool: string, input: unknown) {
  let thrown: unknown
  try {
    await hooks.tool[0]({ tool, input })
  } catch (error) {
    thrown = error
  }
  return thrown
}

describe("plugin setup", () => {
  it("registers both hooks", async () => {
    const hooks = await setup()
    assert.equal(hooks.tool.length, 1)
    assert.equal(hooks.permission.length, 1)
  })

  it("registers nothing in off mode", async () => {
    const hooks = await setup({ mode: "off" })
    assert.equal(hooks.tool.length, 0)
    assert.equal(hooks.permission.length, 0)
  })
})

describe("tool.execute.before", () => {
  it("blocks a destructive command", async () => {
    const hooks = await setup()
    const thrown = await runTool(hooks, "shell", { command: "rm -rf /" })
    assert.ok(thrown instanceof Error)
    assert.match((thrown as Error).message, /opencode-classifier/)
  })

  it("lets a normal command through", async () => {
    const hooks = await setup()
    const thrown = await runTool(hooks, "shell", { command: "ls -la" })
    assert.equal(thrown, undefined)
  })

  it("ignores non shell tools", async () => {
    const hooks = await setup()
    const thrown = await runTool(hooks, "read", { command: "rm -rf /" })
    assert.equal(thrown, undefined)
  })

  it("ignores a shell call without a command", async () => {
    const hooks = await setup()
    const thrown = await runTool(hooks, "shell", { cwd: "/tmp" })
    assert.equal(thrown, undefined)
  })
})

describe("permission.evaluate", () => {
  it("denies a destructive command", async () => {
    const hooks = await setup()
    const event: any = { action: "shell", resources: ["rm -rf /"], effect: "allow" }
    await hooks.permission[0](event)
    assert.equal(event.effect, "deny")
    assert.match(event.message, /opencode-classifier/)
  })

  it("asks for a privileged command", async () => {
    const hooks = await setup()
    const event: any = { action: "shell", resources: ["sudo apt update"], effect: "allow" }
    await hooks.permission[0](event)
    assert.equal(event.effect, "ask")
  })

  it("leaves a normal command allowed", async () => {
    const hooks = await setup()
    const event: any = { action: "shell", resources: ["ls -la"], effect: "allow" }
    await hooks.permission[0](event)
    assert.equal(event.effect, "allow")
  })

  it("ignores other actions", async () => {
    const hooks = await setup()
    const event: any = { action: "read", resources: ["rm -rf /"], effect: "allow" }
    await hooks.permission[0](event)
    assert.equal(event.effect, "allow")
  })
})
