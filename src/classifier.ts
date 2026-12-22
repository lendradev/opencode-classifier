import { classifyByRules, matchRules, ruleIds } from "./rules.ts"
import { resolveAutoMode, type ResolvedAutoMode } from "./automode/sections.ts"
import type { Classification, Verdict } from "./types.ts"
import type { TranscriptTurn } from "./transcript.ts"

export const DEFAULT_RULES = ruleIds()

export interface ResolvedOptions {
  mode: "off" | "rules-only" | "rules+llm" | "llm"
  rules?: string[]
  model?: string
  autoMode: ResolvedAutoMode
}

export function resolveOptions(options: Record<string, any> | undefined): ResolvedOptions {
  const raw = options ?? {}
  const mode =
    raw.mode === "off" || raw.mode === "rules+llm" || raw.mode === "llm" ? raw.mode : "rules-only"
  const llm = raw.llm ?? {}
  return {
    mode,
    rules: Array.isArray(raw.rules) ? raw.rules : undefined,
    model: typeof llm.model === "string" ? llm.model : undefined,
    autoMode: resolveAutoMode(raw),
  }
}

/**
 * Verdicts are ordered by severity, so a rule hit and an LLM hit combine the same way.
 */
function worst(a: Verdict, b: Verdict): Verdict {
  const rank: Record<Verdict, number> = { allow: 0, ask: 1, deny: 2 }
  return rank[a] >= rank[b] ? a : b
}

export interface LlmClassifier {
  classify: (
    command: string,
    cwd?: string,
    turns?: TranscriptTurn[],
    sessionID?: string,
  ) => Promise<Classification>
}

export function denialMessage(command: string, result: Classification): string {
  const rule = result.rule ? ` (${result.rule})` : ""
  return `Blocked by opencode-classifier${rule}: ${result.reason}. Command: ${command}`
}

export interface ClassifyInput {
  command: string
  cwd?: string
  /** The conversation the command sits in: the user's words and the agent's prose. */
  turns?: TranscriptTurn[]
  /** The session the command belongs to. Part of the cache key. */
  sessionID?: string
}

export interface Classifier {
  classify: (input: ClassifyInput) => Promise<Classification>
}

export function createClassifier(options: ResolvedOptions, llm?: LlmClassifier): Classifier {
  return {
    async classify(input) {
      if (options.mode === "off") return { verdict: "allow", reason: "classifier disabled" }

      // **In `llm` mode the rules do not run at all.** The model is the whole
      // judge. The deterministic rules were the strict part: they read a
      // pattern as a verdict, and a command that looked like a pattern got
      // stopped without anybody reading it.
      const byRule = options.mode === "llm" ? undefined : classifyByRules(input.command, options.rules)

      if (options.mode === "rules-only") return byRule!
      if (!llm) return byRule ?? { verdict: "ask", reason: "no classifier configured" }

      // **A rule that already denies ends it.** The deterministic rules are
      // exact, so the model has nothing to add, and asking it anyway spends
      // the whole rule set on a question that is already answered.
      if (byRule?.verdict === "deny") return byRule

      let byLlm: Classification
      try {
        byLlm = await llm.classify(input.command, input.cwd, input.turns, input.sessionID)
      } catch (error) {
        // **The model is unreachable, so the classifier cannot answer.** The
        // message says so in plain words, because the person reading it can
        // do something about it: wait, and try again.
        const detail = error instanceof Error ? error.message : String(error)
        const reason = `The classifier is currently unavailable, so it could not judge this command. Please try again later. (${detail})`
        if (byRule) {
          return {
            verdict: byRule.verdict === "allow" ? "ask" : byRule.verdict,
            reason,
            rule: byRule.rule,
          }
        }
        return { verdict: "ask", reason }
      }

      if (!byRule) return byLlm
      const verdict = worst(byRule.verdict, byLlm.verdict)
      const source = byRule.verdict === verdict ? byRule : byLlm
      // **The cache flag survives the merge.** A verdict that came from the
      // cache is still a cached verdict, whatever the rules said about it.
      return {
        verdict,
        reason: source.reason,
        rule: source.rule,
        ...(byLlm.cached ? { cached: true } : {}),
      }
    },
  }
}

export { classifyByRules, matchRules, ruleIds }
export type { Classification, Verdict }
