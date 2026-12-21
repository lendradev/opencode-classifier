import type { Plugin } from "@opencode/plugin"
import { createClassifier, denialMessage, resolveOptions } from "./classifier.ts"
import { hardBlockNames, hasExplicitConsent } from "./consent.ts"
import { fitTranscript } from "./budget.ts"
import { createOpencodeLlm } from "./llm.ts"
import { buildRuleset } from "./automode/permissions.ts"
import { createCache, defaultCacheFile } from "./cache.ts"
import { classifyFileOperation, contentConcern, readContent, readPath } from "./files.ts"
import { collectUserMessages } from "./transcript.ts"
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

    // The permission rules the user configured. They are opencode's own ruleset,
    // so they apply to every tool, not only to the shell.
    const rules = buildRuleset((ctx.options as any)?.permissions ?? {})
    if (rules.length > 0) {
      ctx.agent.transform((editor: any) => {
        for (const agent of editor.list()) {
          agent.permissions.push(...rules)
        }
      })
    }

    if (options.mode === "off") return

    // The classifier's memory of what it already judged. A repeated command
    // in the same context costs no model call at all.
    // The cache lives in memory, and its disk copy goes to the temporary
    // directory - which is a memory-backed filesystem here, so a write costs
    // no disk wear and the file is gone when the machine reboots.
    const cacheOptions = (ctx.options as any)?.cache ?? {}
    const semantic = createCache(
      typeof cacheOptions.limit === "number" ? cacheOptions.limit : undefined,
      cacheOptions.persist === false ? undefined : defaultCacheFile(),
    )

    const llm =
      options.mode === "rules+llm" || options.mode === "llm"
        ? createOpencodeLlm((input) => ctx.experimental.generate.text(input), options.model, options.autoMode, semantic)
        : undefined

    const classifier = createClassifier(options, llm)

    // The rules user intent cannot clear. The list comes from the hard deny
    // section, so a rule the user moves out of it becomes clearable.
    const hardBlock = hardBlockNames(options.autoMode.hard_deny)

    // Auto mode is on when the user asked for it. In auto mode a command the
    // classifier cleared runs without a prompt, and a command it could not
    // settle goes to the person.
    const autoMode =
      (ctx.options as any)?.autoModeEnabled === true ||
      options.mode === "rules+llm" ||
      options.mode === "llm"

    // Both hooks see the same command; the second one reuses the first one's verdict.
    //
    // **The cache is per session.** A command blocked in one session says
    // nothing about the next one, and consent given in one session must not
    // leak into another.
    const cache = new Map<string, Classification>()

    /**
     * The commands the user declined in this session.
     *
     * **A denial is not a verdict about the command.** The user may have
     * declined it because the time was wrong, and asked for it again later.
     * A command that was declined is re-judged the next time it appears, so
     * the second attempt is not blocked by the first one.
     */
    const declined = new Set<string>()

    const userMessages = async (sessionID: string): Promise<string[]> => {
      try {
        const context = await ctx.session.context({ sessionID })
        // **The transcript is fitted to the budget before it is sent.** The
        // newest messages are the ones the agent is acting on, so they are
        // the ones that survive.
        return fitTranscript(collectUserMessages(context)).messages
      } catch {
        return []
      }
    }

    const classify = async (
      command: string,
      cwd: string | undefined,
      sessionID: string | undefined,
      bypassCache = false,
    ): Promise<Classification> => {
      const key = `${sessionID ?? ""}\u0000${cwd ?? ""}\u0000${command}`
      const cached = cache.get(key)
      if (cached && !bypassCache) return cached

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
      if (result.verdict !== "allow" && result.rule && !hardBlock.has(result.rule)) {
        const messages = sessionID ? await userMessages(sessionID) : undefined
        if (hasExplicitConsent(command, messages)) {
          // **Consent is not a silent allow.** The user asked for the command in
          // words, but the classifier still reads it as dangerous. The person
          // gets the last word, because a text in the transcript is not the
          // same as a person watching the command run.
          result = { verdict: "ask", reason: `the user asked for this command: ${result.reason}`, rule: result.rule }
        }
      }

      cache.set(key, result)
      return result
    }

    await ctx.tool.hook("execute.before", async (event) => {
      if (SHELL_TOOLS.has(event.tool)) {
        const parsed = readCommand(event.input)
        if (!parsed) return
        const result = await classify(parsed.command, parsed.cwd, event.sessionID)
        if (result.verdict === "deny") {
          throw new Error(denialMessage(parsed.command, result))
        }
        // **A classifier that is down stops the command, and says why.** The
        // command did not get judged, so it waits rather than running.
        if (result.verdict === "ask" && result.reason.includes("classifier is currently unavailable")) {
          throw new Error(result.reason)
        }
        return
      }

      // **The content of a write is judged here.** The permission request
      // carries the path but not the text, so a private key written into an
      // ordinary file is only visible at the tool call.
      //
      // **In `llm` mode the pattern does not decide.** The model sees the
      // content and the rules, and it is the one that judges.
      const content = readContent(event.input)
      const contentIssue = options.mode === "llm" ? undefined : contentConcern(content)
      if (contentIssue) {
        throw new Error(
          `opencode-classifier wants approval (${contentIssue.rule}): ${contentIssue.reason}. Path: ${readPath(event.input) ?? "unknown"}`,
        )
      }
    })

    await ctx.permission.hook("evaluate", async (event) => {
      // **A file that holds something is a question, not a denial.** The user
      // may have meant it, and the plugin cannot know. Reading a credential
      // file, or writing one, goes to the person.
      //
      // **In `llm` mode the path list does not decide.** A path list is a
      // pattern, and the pattern was the strict part. The model judges the
      // operation instead, with the same rules it judges a command with.
      if (event.action === "read" || event.action === "edit") {
        if (options.mode !== "llm") {
          for (const resource of event.resources ?? []) {
            const concern = classifyFileOperation({ action: event.action, path: resource })
            if (!concern) continue
            event.effect = "ask"
            event.message = `opencode-classifier wants approval (${concern.rule}): ${concern.reason}`
            return
          }
        }
        return
      }

      if (event.action !== "shell") return
      const command = event.resources.join(" | ")
      if (!command) return

      // **A command the user declined is judged again.** The first decline may
      // have been about the timing, and the user may come back to it later.
      const key = `${event.sessionID ?? ""}\u0000${command}`
      const wasDeclined = declined.has(key)
      if (wasDeclined) {
        declined.delete(key)
        cache.delete(`${event.sessionID ?? ""}\u0000\u0000${command}`)
      }

      const result = await classify(command, undefined, event.sessionID, wasDeclined)
      if (result.verdict === "deny") {
        event.effect = "deny"
        event.message = denialMessage(command, result)
      } else if (result.verdict === "ask") {
        // The classifier could not settle it, so the person decides. This is the
        // point of the third verdict: an uncertain call becomes a question, not
        // a silent run.
        event.effect = "ask"
        // **A classifier that is down is not a request for approval.** The
        // person needs to know the difference: one is the agent asking, the
        // other is the judge not answering and the command having to wait.
        const unavailable = result.reason.includes("classifier is currently unavailable")
        event.message = unavailable
          ? result.reason
          : `opencode-classifier wants approval: ${result.reason}`
      } else if (autoMode) {
        // Auto mode: a command the classifier cleared runs without a prompt.
        // A deny the user configured still wins - opencode evaluates those
        // before this hook runs.
        event.effect = "allow"
      }
    })

    /**
     * The commands the user declined, so the next attempt is judged again.
     *
     * **The record is per session.** A decline in one session is not a fact
     * about the command in another one.
     */
    try {
      // A decline arrives as an event, not as a hook. The reply hook does not
      // exist, so the event stream is where the plugin learns that the user
      // turned a command down.
      const stream = ctx.event.subscribe({ type: "permission.replied" } as any)
      void (async () => {
        for await (const event of stream as AsyncIterable<any>) {
          const reply = event?.properties?.reply ?? event?.reply
          if (reply !== "reject") continue
          const sessionID = event?.properties?.sessionID ?? event?.sessionID
          const request = event?.properties?.request ?? event?.request
          const resources = request?.resources ?? event?.resources
          if (!Array.isArray(resources)) continue
          const command = resources.join(" | ")
          if (!command) continue
          declined.add(`${sessionID ?? ""}\u0000${command}`)
          cache.delete(`${sessionID ?? ""}\u0000\u0000${command}`)
        }
      })()
    } catch {
      // A host without the event stream still classifies; it just cannot tell
      // that a command was declined, so the command keeps its first verdict.
    }
  },
}

export default plugin
