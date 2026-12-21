import { classifyByRules, matchRules, ruleIds } from "./rules.ts"
import { resolveAutoMode, type ResolvedAutoMode } from "./automode/sections.ts"
import type { Classification, Verdict } from "./types.ts"

export const DEFAULT_RULES = ruleIds()

export interface ResolvedOptions {
  mode: "off" | "rules-only" | "rules+llm"
  rules?: string[]
  model?: string
  autoMode: ResolvedAutoMode
}

export function resolveOptions(options: Record<string, any> | undefined): ResolvedOptions {
  const raw = options ?? {}
  const mode = raw.mode === "off" || raw.mode === "rules+llm" ? raw.mode : "rules-only"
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
  classify: (command: string, cwd?: string, userMessages?: string[]) => Promise<Classification>
}

export function denialMessage(command: string, result: Classification): string {
  const rule = result.rule ? ` (${result.rule})` : ""
  return `Blocked by opencode-classifier${rule}: ${result.reason}. Command: ${command}`
}

export interface ClassifyInput {
  command: string
  cwd?: string
  userMessages?: string[]
}

export interface Classifier {
  classify: (input: ClassifyInput) => Promise<Classification>
}

export function createClassifier(options: ResolvedOptions, llm?: LlmClassifier): Classifier {
  return {
    async classify(input) {
      if (options.mode === "off") return { verdict: "allow", reason: "classifier disabled" }

      const byRule = classifyByRules(input.command, options.rules)

      if (options.mode === "rules-only" || !llm) return byRule

      // **A rule that already denies ends it.** The deterministic rules are
      // exact, so the model has nothing to add, and asking it anyway spends
      // the whole rule set on a question that is already answered. This is
      // where most of the token budget goes, and much of it goes on commands
      // the rules caught by themselves.
      if (byRule.verdict === "deny") return byRule

      let byLlm: Classification
      try {
        byLlm = await llm.classify(input.command, input.cwd, input.userMessages)
      } catch (error) {
        // The model is unreachable. The rules still stand, and an undecided command
        // waits for a person rather than being allowed.
        const reason = `classifier unavailable: ${error instanceof Error ? error.message : String(error)}`
        return { verdict: byRule.verdict === "allow" ? "ask" : byRule.verdict, reason, rule: byRule.rule }
      }

      const verdict = worst(byRule.verdict, byLlm.verdict)
      const source = byRule.verdict === verdict ? byRule : byLlm
      return { verdict, reason: source.reason, rule: source.rule }
    },
  }
}

export { classifyByRules, matchRules, ruleIds }
export type { Classification, Verdict }
