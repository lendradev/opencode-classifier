export type Verdict = "allow" | "ask" | "deny"

export interface Classification {
  verdict: Verdict
  reason: string
  rule?: string
  /**
   * True when the verdict came from the cache instead of from the model.
   *
   * **The counters need to know.** A command the cache answered is a command
   * the model did not see, and that is the number that says how much work
   * the cache saved.
   */
  cached?: boolean
}

export interface ClassifierOptions {
  mode?: "off" | "rules-only" | "rules+llm" | "llm"
  rules?: string[]
  llm?: {
    model?: string
    baseURL?: string
    apiKey?: string
  }
  /**
   * The auto mode sections. Each list holds rules in prose; the literal
   * `$defaults` inherits the built-in list at that position.
   */
  autoMode?: {
    source?: "cli" | "builtin"
    allow?: string[]
    soft_deny?: string[]
    hard_deny?: string[]
    environment?: string[]
    classifyAllShell?: boolean
  }
  /**
   * Permission rules in the `Tool(specifier)` syntax. A rule in `allow` runs
   * without asking, one in `deny` never runs, one in `ask` always prompts.
   */
  permissions?: {
    allow?: RawPermissionRule[]
    deny?: RawPermissionRule[]
    ask?: RawPermissionRule[]
  }
}

/** A permission rule as written in config, before it is resolved. */
export type RawPermissionRule =
  | string
  | { action: string; resource?: string; effect: "allow" | "ask" | "deny" }
