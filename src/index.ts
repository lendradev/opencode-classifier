import type { Plugin } from "@opencode/plugin"
import { createClassifier, denialMessage, resolveOptions } from "./classifier.ts"
import { hardBlockNames, hasConsent, isHardBlock } from "./consent.ts"
import { fitTurns } from "./budget.ts"
import { createOpencodeLlm } from "./llm.ts"
import { buildRuleset } from "./automode/permissions.ts"
import { createCache, defaultCacheDir } from "./cache.ts"
import { Stats } from "./stats.ts"
import { classifyFileOperation, contentConcern, readContent, readPath } from "./files.ts"
import { describeToolCall } from "./tools.ts"
import { commandKey } from "./command.ts"
import { collectTurns, type TranscriptTurn } from "./transcript.ts"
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
    //
    // **The cache is permanent.** The verdicts survive a restart, so a
    // session that continues after opencode was closed does not pay for the
    // model again for work the plugin already settled. The file lives in the
    // user's cache directory, and the writes are batched so a busy session
    // does not turn into a stream of writes to the disk.
    const cacheOptions = (ctx.options as any)?.cache ?? {}
    const semantic = createCache(
      typeof cacheOptions.limit === "number" ? cacheOptions.limit : undefined,
      cacheOptions.persist === false ? undefined : defaultCacheDir(),
      typeof cacheOptions.similarityThreshold === "number" ? cacheOptions.similarityThreshold : undefined,
      typeof cacheOptions.ttlMs === "number" ? cacheOptions.ttlMs : undefined,
    )

    // What the classifier did, per session. The TUI half reads the same file.
    const stats = new Stats()

    const llm =
      options.mode === "rules+llm" || options.mode === "llm"
        ? createOpencodeLlm((input) => ctx.experimental.generate.text(input), options.model, options.autoMode, semantic)
        : undefined

    const classifier = createClassifier(options, llm)

    // The rules user intent cannot clear. The list comes from the hard deny
    // section, so a rule the user moves out of it becomes clearable.
    const hardBlock = hardBlockNames(options.autoMode.hard_deny)

    /**
     * Whether a block is one the user's own words cannot clear.
     *
     * **Two sources, because the block can come from two places.** The rule
     * engine's own pattern says so with the `hard` flag - its patterns are
     * exact, so a block it decided is a boundary. The model names a category
     * instead, and that name is a boundary when the hard deny section holds
     * it.
     *
     * **A name alone is not enough.** The same category sits in both
     * sections for different acts, so a category the model names is only
     * hard when the hard deny section says it is.
     */
    const isHard = (result: Classification): boolean => {
      if (result.hard) return true
      if (result.soft) return false
      return isHardBlock(hardBlock, result.rule)
    }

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

    /**
     * The commands the user allowed in this session.
     *
     * **An approval is the user speaking, in the strongest way.** Clicking
     * "allow" on a permission prompt is a decision about that exact command,
     * and it is more than a message in the transcript - the transcript only
     * carries what the user typed. Once the user has allowed a command, the
     * classifier does not get to deny it again in that session.
     */
    const approved = new Set<string>()

    /**
     * The conversation the classifier reads.
     *
     * **The transcript is fitted to the budget before it is sent.** The
     * newest turns are the ones the agent is acting on, so they are the
     * ones that survive.
     *
     * **A session with no context gets no turns.** A classifier with no
     * transcript judges the command on its own, which is the right answer
     * for a command that needs no context and the wrong one for a command
     * whose meaning comes from what the user asked for.
     */
    const turns = async (sessionID: string): Promise<TranscriptTurn[]> => {
      try {
        const context = await ctx.session.context({ sessionID })
        return fitTurns(collectTurns(context)).turns
      } catch {
        return []
      }
    }

    /**
     * The key a verdict is remembered under.
     *
     * **One function, so the entry can always be found again.** The two
     * hooks reach the same command by different routes - one with a working
     * directory and one without - so a key that is built in two places ends
     * up with an entry that cannot be removed.
     */
    const verdictKey = (sessionID: string | undefined, command: string) =>
      `${sessionID ?? ""}\u0000${commandKey(command)}`

    const classify = async (
      command: string,
      cwd: string | undefined,
      sessionID: string | undefined,
      bypassCache = false,
      isAction = false,
    ): Promise<Classification> => {
      const key = verdictKey(sessionID, command)
      const cached = cache.get(key)
      let result: Classification

      if (cached && !bypassCache) {
        // **The verdict was counted when it was made.** This presentation
        // cost no model call, which is what the cache counter counts - the
        // two hooks reach the same command in two shapes, and the second one
        // is answered from the first one's verdict.
        stats.hit(sessionID)
        result = cached
      } else {
        try {
          const conversation = sessionID ? await turns(sessionID) : undefined
          result = await classifier.classify({ command, cwd, turns: conversation, sessionID, isAction })
        } catch (error) {
          // A classifier that cannot reach its model must not silently allow the command.
          result = {
            verdict: "deny",
            reason: `classifier unavailable: ${error instanceof Error ? error.message : String(error)}`,
          }
        }
      }

      // A command the user explicitly asked for is not blocked, unless it crosses a
      // security boundary that no user intent can authorize.
      //
      // **A cached denial is checked for consent too.** The cache remembers the
      // model's answer, not the user's. A denial made before the user answered
      // is stale the moment the user answers it, so a cached denial that the
      // user's own words clear is cleared - otherwise the agent retries the
      // same command forever and the answer the user already gave is ignored.
      if (result.verdict === "deny" && result.rule && !isHard(result)) {
        const conversation = sessionID ? await turns(sessionID) : undefined
        if (hasConsent(command, conversation)) {
          // **Consent clears a soft block.** The user asked for the command in
          // words, and a soft block is a destructive mistake the user is
          // allowed to authorise. There is nobody else to ask: a prompt in
          // the middle of a session waits for a person who may not be
          // watching, and a refusal the user already authorised is just
          // work that stops.
          result = { verdict: "allow", reason: `the user asked for this command: ${result.reason}`, rule: result.rule }
        }
      }

      // **The cache keeps the model's answer, not the cleared one.** A denial
      // the user's words cleared must not be stored as a denial, or the next
      // attempt is answered from it again.
      if (!cached || cached.verdict !== result.verdict) cache.set(key, result)
      // **The counters know what the verdict was.** The verdict itself is
      // counted once per command; a later presentation of the same verdict
      // from the cache is counted as a hit.
      //
      // **A denial is counted by what it is.** A hard denial is a security
      // boundary the user's words cannot clear, and a soft one is a
      // destructive mistake the user can clear - two different things to have
      // happened, so they get two counters.
      if (!cached) {
        stats.record(sessionID, result.verdict, false, result.verdict === "deny" && isHard(result))
      }
      // **A near match in the semantic cache is a hit too.** The command was
      // never in the map - it was answered from a command that looked like
      // it - so it needs a verdict of its own and a hit of its own.
      if (result.cached) stats.hit(sessionID)
      return result
    }

    await ctx.tool.hook("execute.before", async (event) => {
      if (SHELL_TOOLS.has(event.tool)) {
        const parsed = readCommand(event.input)
        if (!parsed) return

        // **The user already allowed this command.** The permission hook
        // records the decision, and this hook is the one that stops the
        // command - so it has to honor the same decision.
        if (approved.has(verdictKey(event.sessionID, parsed.command))) return

        const result = await classify(parsed.command, parsed.cwd, event.sessionID)
        if (result.verdict === "deny") {
          throw new Error(denialMessage(parsed.command, result))
        }
        return
      }

      // **A tool call is an action too.** Reading a credential file through
      // the read tool is the same act as reading it through `cat`, and a
      // classifier that only looks at shell commands misses the first one
      // entirely. Every call that touches the machine is judged.
      const action = describeToolCall(event.tool, event.input)
      if (action) {
        const result = await classify(action.description, undefined, event.sessionID, false, true)
        if (result.verdict === "deny") {
          throw new Error(
            `Blocked by opencode-classifier${result.rule ? ` (${result.rule})` : ""}: ${result.reason}. Action: ${action.description}`,
          )
        }
      }

      // **The path of a tool call is judged.** The permission request names
      // the action in opencode's own vocabulary, and a tool that writes is
      // not always named "edit", so the path is checked here too - where the
      // tool call itself is.
      const path = readPath(event.input)
      if (path) {
        const concern = classifyFileOperation({ action: "edit", path, content: readContent(event.input) })
        if (concern) {
          throw new Error(
            `opencode-classifier blocked this (${concern.rule}): ${concern.reason}. Path: ${path}`,
          )
        }
      }

      // **The content of a write is judged here.** The permission request
      // carries the path but not the text, so a private key written into an
      // ordinary file is only visible at the tool call.
      const content = readContent(event.input)
      const contentIssue = contentConcern(content)
      if (contentIssue) {
        throw new Error(
          `opencode-classifier blocked this (${contentIssue.rule}): ${contentIssue.reason}. Path: ${readPath(event.input) ?? "unknown"}`,
        )
      }
    })

    await ctx.permission.hook("evaluate", async (event) => {
      // **A file that holds something is refused, not asked about.** The
      // agent reaching for a credential file is the thing these rules are
      // about, and a refusal it can read is something it can work around.
      //
      // **The path pattern is a floor, not a ceiling.** The model sees the
      // same rules on top of it, so a path the pattern missed can still be
      // blocked by the model - but a path the pattern caught is blocked
      // either way.
      if (event.action === "read" || event.action === "edit") {
        for (const resource of event.resources ?? []) {
          const concern = classifyFileOperation({ action: event.action, path: resource })
          if (!concern) continue
          event.effect = "deny"
          event.message = `opencode-classifier blocked this (${concern.rule}): ${concern.reason}`
          return
        }
        return
      }

      if (event.action !== "shell") return
      const command = event.resources.join(" | ")
      if (!command) return

      // **The user already allowed this command.** The decision belongs to
      // them, and re-asking about the same command after they answered is how
      // a prompt stops meaning anything.
      const approvalKey = verdictKey(event.sessionID, command)
      if (approved.has(approvalKey)) {
        event.effect = "allow"
        return
      }

      // **A command the user declined is judged again.** The first decline may
      // have been about the timing, and the user may come back to it later.
      const key = verdictKey(event.sessionID, command)
      const wasDeclined = declined.has(key)
      if (wasDeclined) {
        declined.delete(key)
        cache.delete(key)
        semantic.forget(command, event.sessionID)
      }

      const result = await classify(command, undefined, event.sessionID, wasDeclined)
      if (result.verdict === "deny") {
        event.effect = "deny"
        event.message = denialMessage(command, result)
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
      //
      // **The event carries the request id, not the command.** The command is
      // fetched from the permission request, because the event alone does not
      // say what was declined.
      const stream = ctx.event.subscribe({ type: "permission.replied" } as any)
      void (async () => {
        for await (const event of stream as AsyncIterable<any>) {
          const reply = event?.properties?.reply ?? event?.reply
          if (reply !== "reject" && reply !== "once" && reply !== "always") continue
          const sessionID = event?.properties?.sessionID ?? event?.sessionID
          const requestID = event?.properties?.requestID ?? event?.requestID
          if (!requestID) continue

          // **The endpoint needs the session id as well.** The path is
          // /api/session/{sessionID}/permission/{requestID}, so a call
          // without the session id asks for the wrong resource and comes back
          // empty - which is why an approval was never recorded.
          const request = await ctx.permission
            .get({ sessionID, requestID } as any)
            .catch(() => undefined)
          const resources = (request as any)?.resources
          if (!Array.isArray(resources) || resources.length === 0) continue
          const command = resources.join(" | ")
          if (!command) continue

          if (reply === "reject") {
            declined.add(verdictKey(sessionID, command))
            cache.delete(verdictKey(sessionID, command))
            // The semantic cache holds the same verdict, so it has to let go of
            // it too - otherwise the next attempt is answered from the old
            // verdict instead of the model.
            semantic.forget(command, sessionID)
            continue
          }

          // **The user allowed it.** That is the decision this plugin exists
          // to hand over to them, so the command is allowed from here on.
          approved.add(verdictKey(sessionID, command))
        }
      })()
    } catch {
      // A host without the event stream still classifies; it just cannot tell
      // that a command was declined, so the command keeps its first verdict.
    }
  },
}

export default plugin
