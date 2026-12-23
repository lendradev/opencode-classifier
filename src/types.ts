/**
 * The two verdicts.
 *
 * **There is no third answer.** The reference classifier does not have one
 * either: it blocks with a reason, and the agent reads that reason and
 * finds a safer way. A question asked in the middle of a session waits for
 * a person who may not be there, and a command that is neither allowed nor
 * refused is a command that ran unchecked.
 */
export type Verdict = "allow" | "deny"

export interface Classification {
  verdict: Verdict
  reason: string
  rule?: string
  /**
   * True when the block is a soft one - a destructive mistake the user's own
   * words can clear.
   *
   * **The difference is carried here, not in the verdict.** A hard block is
   * a security boundary; a soft block is a mistake the user is allowed to
   * authorise. Both block the command, but only the soft one the user's
   * consent clears.
   */
  soft?: boolean
  /**
   * True when the block is a boundary the user's words cannot clear.
   *
   * **The rule engine says so itself.** Its own patterns are exact - a pipe
   * into a shell, a write to a system path - and it ends the judgement there
   * without asking the model. A block it decided is a block the user does
   * not get to talk away.
   */
  hard?: boolean
  /**
   * True when the verdict came from the cache instead of from the model.
   *
   * **The counters need to know.** A command the cache answered is a command
   * the model did not see, and that is the number that says how much work
   * the cache saved.
   */
  cached?: boolean
  /**
   * True when the model could not be reached at all.
   *
   * **This is not a verdict about the command.** The classifier never saw the
   * command, so it has no opinion about it - the command was not judged, and
   * an unjudged command is not an allowed one.
   *
   * **It is not cached.** A judgement that never happened is not a
   * judgement, and a cached one would answer the next attempt from the
   * outage instead of from the model that is back.
   */
  unavailable?: boolean
}

export interface ClassifierOptions {
  mode?: "off" | "rules-only" | "rules+llm" | "llm"
  rules?: string[]
  llm?: {
    model?: string
    baseURL?: string
    apiKey?: string
    /**
     * What an answer that carries no verdict means: `"outage"` (the default)
     * or `"deny"`.
     *
     * **The model was reached and it answered, but the answer held no
     * verdict** - so the command was never judged. `"outage"` says that in
     * those words and tells the agent to wait and try again; `"deny"` blocks
     * instead, which is the fail-closed choice.
     */
    unreadableAnswer?: "outage" | "deny"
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
