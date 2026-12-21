import { readFileSync } from "node:fs"

const bundle = await import("/plugins/opencode-classifier/dist/index.js")
const plugin = bundle.default

const hooks = { tool: [], permission: [] }

const ctx = {
  options: JSON.parse(process.env.PLUGIN_OPTIONS ?? "{}"),
  agent: {
    transform: async (callback) => callback({ list: () => [] }),
  },
  tool: {
    hook: async (_name, callback) => hooks.tool.push(callback),
  },
  permission: {
    hook: async (_name, callback) => hooks.permission.push(callback),
  },
  session: {
    context: async () => [],
  },
  experimental: {
    generate: {
      text: async () => ({ text: "<block>no</block>" }),
    },
  },
}

await plugin.setup(ctx)

const cases = JSON.parse(readFileSync("/cases.json", "utf8"))
let failed = 0

for (const testCase of cases) {
  let thrown
  try {
    await hooks.tool[0]({ tool: "shell", input: { command: testCase.command }, sessionID: "ses_1" })
  } catch (error) {
    thrown = error
  }

  const blocked = thrown instanceof Error && /opencode-classifier/.test(thrown.message)
  const passed = testCase.expect === "blocked" ? blocked : !blocked

  console.log(`${passed ? "PASS" : "FAIL"} | ${testCase.expect.padEnd(7)} | ${testCase.command}`)
  if (!passed) {
    failed++
    console.log(`       -> ${thrown?.message ?? "not blocked"}`)
  }
}

console.log(failed === 0 ? "ALL CASES PASSED" : `${failed} CASES FAILED`)
process.exit(failed === 0 ? 0 : 1)
