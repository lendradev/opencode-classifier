import type { Plugin } from "@opencode/plugin"
import { createClassifier, denialMessage, resolveOptions } from "./classifier.ts"
import { createHttpLlm } from "./llm.ts"
import type { Classification } from "./types.ts"

type PluginDefinition = Plugin.Plugin

const SHELL_TOOLS = new Set(["shell", "bash"])

function readCommand(input: unknown): { command: string; cwd?: string } | undefined {
  if (typeof input !== "object" || input === null) return undefined
  const record = input as Record<string, unknown>
  const command = record.command
  if (typeof command !== "string" || command.length === 0) return undefined
  const cwd = typeof record.cwd === "string" ? record.cwd : undefined
  return { command, cwd }
}

// The plugin object is exported directly rather than through `Plugin.define`, so the
// bundle carries no runtime dependency on `@opencode/plugin`.
const plugin: PluginDefinition = {
  id: "opencode-classifier",
  async setup(ctx) {
    const options = resolveOptions(ctx.options)

    if (options.mode === "off") return

    const llm =
      options.mode === "rules+llm" && options.model && options.baseURL && options.apiKey
        ? createHttpLlm({ model: options.model, baseURL: options.baseURL, apiKey: options.apiKey })
        : undefined

    const classifier = createClassifier(options, llm)

    // Both hooks see the same command; the second one reuses the first one's verdict.
    const cache = new Map<string, Classification>()

    const classify = async (command: string, cwd?: string): Promise<Classification> => {
      const key = `${cwd ?? ""}\u0000${command}`
      const cached = cache.get(key)
      if (cached) return cached

      let result: Classification
      try {
        result = await classifier.classify({ command, cwd })
      } catch (error) {
        // A classifier that cannot reach its model must not silently allow the command.
        result = {
          verdict: "ask",
          reason: `classifier unavailable: ${error instanceof Error ? error.message : String(error)}`,
        }
      }
      cache.set(key, result)
      return result
    }

    await ctx.tool.hook("execute.before", async (event) => {
      if (!SHELL_TOOLS.has(event.tool)) return
      const parsed = readCommand(event.input)
      if (!parsed) return

      const result = await classify(parsed.command, parsed.cwd)
      if (result.verdict === "deny") {
        throw new Error(denialMessage(parsed.command, result))
      }
    })

    await ctx.permission.hook("evaluate", async (event) => {
      if (event.action !== "shell") return
      const command = event.resources.join(" | ")
      if (!command) return

      const result = await classify(command)
      if (result.verdict === "deny") {
        event.effect = "deny"
        event.message = denialMessage(command, result)
      } else if (result.verdict === "ask") {
        event.effect = "ask"
        event.message = `opencode-classifier wants approval: ${result.reason}`
      }
    })
  },
}

export default plugin
