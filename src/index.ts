import type { Plugin } from "@opencode/plugin"
import { createClassifier, denialMessage, resolveOptions } from "./classifier.ts"
import { hasExplicitConsent, HARD_BLOCK_RULES } from "./consent.ts"
import { trimToBudget } from "./context.ts"
import { createOpencodeLlm } from "./llm.ts"
import type { Classification } from "./types.ts"

type PluginDefinition = Plugin.Plugin

const SHELL_TOOLS = new Set(["shell", "bash"])

function readCommand(input: unknown): { command: string; cwd?: string } | undefined {
  if (typeof input !== "object" || input === null) return undefined
  const record = input as Record<string, unknown>
  const command = record.command
  if (typeof command !== "string" || command.length === 0) return undefined
  const cwd = typeof record.workdir === "string" ? record.workdir : undefined
  return { command, cwd }
}

interface UserMessage {
  role: string
  text: string
}

// The plugin object is exported directly rather than through `Plugin.define`, so the
// bundle carries no runtime dependency on `@opencode/plugin`.
const plugin: PluginDefinition = {
  id: "opencode-classifier",
  async setup(ctx) {
    const options = resolveOptions(ctx.options)

    if (options.mode === "off") return

    const llm =
      options.mode === "rules+llm"
        ? createOpencodeLlm((input) => ctx.experimental.generate.text(input), options.model)
        : undefined

    const classifier = createClassifier(options, llm)

    // Both hooks see the same command; the second one reuses the first one's verdict.
    const cache = new Map<string, Classification>()

    const userMessages = async (sessionID: string): Promise<string[]> => {
      try {
        const context = await ctx.session.context({ sessionID })
        const texts = context
          .filter((message: any) => message.type === "user" && typeof message.text === "string")
          .map((message: any) => message.text as string)
        return trimToBudget(texts)
      } catch {
        return []
      }
    }

    const classify = async (
      command: string,
      cwd: string | undefined,
      sessionID: string | undefined,
    ): Promise<Classification> => {
      const key = `${cwd ?? ""}\u0000${command}`
      const cached = cache.get(key)
      if (cached) return cached

      let result: Classification
      try {
        const messages = sessionID ? await userMessages(sessionID) : undefined
        result = await classifier.classify({ command, cwd, userMessages: messages })
      } catch (error) {
        // A classifier that cannot reach its model must not silently allow the command.
        result = {
          verdict: "ask",
          reason: `classifier unavailable: ${error instanceof Error ? error.message : String(error)}`,
        }
      }

      // A command the user explicitly asked for is not blocked, unless it crosses a
      // security boundary that no user intent can authorize.
      if (result.verdict !== "allow" && result.rule && !HARD_BLOCK_RULES.has(result.rule)) {
        const messages = sessionID ? await userMessages(sessionID) : undefined
        if (hasExplicitConsent(command, messages)) {
          result = { verdict: "allow", reason: "the user asked for this command" }
        }
      }

      cache.set(key, result)
      return result
    }

    await ctx.tool.hook("execute.before", async (event) => {
      if (!SHELL_TOOLS.has(event.tool)) return
      const parsed = readCommand(event.input)
      if (!parsed) return

      const result = await classify(parsed.command, parsed.cwd, event.sessionID)
      if (result.verdict === "deny") {
        throw new Error(denialMessage(parsed.command, result))
      }
    })

    await ctx.permission.hook("evaluate", async (event) => {
      if (event.action !== "shell") return
      const command = event.resources.join(" | ")
      if (!command) return

      const result = await classify(command, undefined, event.sessionID)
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
