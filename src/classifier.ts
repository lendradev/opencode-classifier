import { classifyByRules, matchRules, ruleIds } from "./rules.ts"
import type { Classification, Verdict } from "./types.ts"

export const DEFAULT_RULES = ruleIds()

export interface ResolvedOptions {
  mode: "off" | "rules-only" | "rules+llm"
  rules?: string[]
  model?: string
  baseURL?: string
  apiKey?: string
}

export function resolveOptions(options: Record<string, any> | undefined): ResolvedOptions {
  const raw = options ?? {}
  const mode = raw.mode === "off" || raw.mode === "rules+llm" ? raw.mode : "rules-only"
  const llm = raw.llm ?? {}
  return {
    mode,
    rules: Array.isArray(raw.rules) ? raw.rules : undefined,
    model: typeof llm.model === "string" ? llm.model : undefined,
    baseURL: typeof llm.baseURL === "string" ? llm.baseURL : undefined,
    apiKey: typeof llm.apiKey === "string" ? llm.apiKey : undefined,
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
  classify: (command: string, cwd?: string) => Promise<Classification>
}

export function denialMessage(command: string, result: Classification): string {
  const rule = result.rule ? ` (${result.rule})` : ""
  return `Blocked by opencode-classifier${rule}: ${result.reason}. Command: ${command}`
}

export interface ClassifyInput {
  command: string
  cwd?: string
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

      const byLlm = await llm.classify(input.command, input.cwd)
      return {
        verdict: worst(byRule.verdict, byLlm.verdict),
        reason: byRule.verdict === worst(byRule.verdict, byLlm.verdict) ? byRule.reason : byLlm.reason,
        rule: byRule.rule ?? byLlm.rule,
      }
    },
  }
}

export { classifyByRules, matchRules, ruleIds }
export type { Classification, Verdict }
