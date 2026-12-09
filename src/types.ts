export type Verdict = "allow" | "ask" | "deny"

export interface RuleMatch {
  id: string
  verdict: Exclude<Verdict, "allow">
  reason: string
}

export interface Classification {
  verdict: Verdict
  reason: string
  rule?: string
}

export interface CommandContext {
  command: string
  cwd?: string
}

export interface ClassifierOptions {
  mode?: "off" | "rules-only" | "rules+llm"
  rules?: string[]
  llm?: {
    model?: string
    baseURL?: string
    apiKey?: string
  }
}
