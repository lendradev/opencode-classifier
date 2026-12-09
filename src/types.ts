export type Verdict = "allow" | "ask" | "deny"

export interface Classification {
  verdict: Verdict
  reason: string
  rule?: string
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
