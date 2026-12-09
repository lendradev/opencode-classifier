import { readFileSync } from "node:fs"

const bundle = await import("/plugins/opencode-classifier/dist/index.js")
const plugin = bundle.default

const hooks = { tool: [], permission: [] }

const ctx = {
  options: JSON.parse(process.env.PLUGIN_OPTIONS ?? "{}"),
  tool: {
    hook: async (_name, callback) => hooks.tool.push(callback),
  },
  permission: {
    hook: async (_name, callback) => hooks.permission.push(callback),
  },
  session: {
    context: async () => (process.env.USER_TEXTS ? JSON.parse(process.env.USER_TEXTS) : []).map((text, index) => ({ type: "user", text, id: `m${index}` })),
  },
  experimental: {
    generate: {
      text: async ({ prompt, model }) => {
        console.log(`[llm] model=${JSON.stringify(model)}`)
        const response = await fetch("http://127.0.0.1:20130/v1/chat/completions", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${process.env.ROUTER_KEY}`,
          },
          body: JSON.stringify({
            model: model?.id ?? "claude-sonnet-5-5",
            max_tokens: 400,
            messages: [{ role: "user", content: prompt }],
          }),
        })
        if (!response.ok) throw new Error(`provider status ${response.status}`)
        const payload = await response.json()
        const text = payload.choices?.[0]?.message?.content ?? ""
        console.log(`[llm] reply: ${text.replace(/\s+/g, " ").slice(0, 160)}`)
        return { text }
      },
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
