import { execFileSync } from "node:child_process"
import type { RuleDetail } from "../prompt.ts"
import BUILTIN from "./defaults.json"

/**
 * The four sections the auto mode classifier is built from.
 *
 * **The sections are rules, not slugs.** Every entry is one rule in prose: a
 * name, and the condition that makes an action match it. The classifier reads
 * them as written, so a rule the user adds behaves exactly like a built-in
 * one.
 */
export interface AutoModeSections {
  allow: string[]
  soft_deny: string[]
  hard_deny: string[]
  environment: string[]
}

export interface ResolvedAutoMode {
  allow: string[]
  soft_deny: string[]
  hard_deny: string[]
  environment: string[]
  /** Route every shell command through the classifier, ignoring shell allow rules. */
  classifyAllShell: boolean
  /**
   * How much of each rule goes into the prompt.
   *
   * **The compact form is the default.** The full soft block section is
   * sixty thousand characters, and it goes on every command. The compact form
   * names every rule and keeps the condition it states, which is enough to
   * stop the model from ignoring a category, and it costs a third of the
   * tokens.
   */
  ruleDetail: RuleDetail
}

/** The literal that inherits the built-in list at that position. */
export const DEFAULTS = "$defaults"


let cached: AutoModeSections | undefined

/** The built-in sections, read once from the bundled copy. */
export function builtinSections(): AutoModeSections {
  if (!cached) {
    const raw = BUILTIN as AutoModeSections
    cached = {
      allow: raw.allow ?? [],
      soft_deny: raw.soft_deny ?? [],
      hard_deny: raw.hard_deny ?? [],
      environment: raw.environment ?? [],
    }
  }
  return cached
}

/**
 * The sections as `claude auto-mode defaults` prints them.
 *
 * **The local CLI is the source of truth.** When it is installed, the rules
 * come from the same place Claude Code reads them from, so the two never drift.
 * The copy on disk is the fallback for a machine without the CLI.
 */
export function cliSections(binary = "claude"): AutoModeSections | undefined {
  try {
    const out = execFileSync(binary, ["auto-mode", "defaults"], {
      encoding: "utf8",
      timeout: 15_000,
      stdio: ["ignore", "pipe", "ignore"],
    })
    const parsed = JSON.parse(out) as Partial<AutoModeSections>
    if (!parsed || !Array.isArray(parsed.soft_deny)) return undefined
    return {
      allow: parsed.allow ?? [],
      soft_deny: parsed.soft_deny ?? [],
      hard_deny: parsed.hard_deny ?? [],
      environment: parsed.environment ?? [],
    }
  } catch {
    return undefined
  }
}

/**
 * Merges a user list with the built-in one.
 *
 * **`$defaults` inherits the built-in list at that position.** A user list that
 * omits it replaces the built-in list entirely, which is how a user narrows
 * the rules down. A user list that names it keeps the built-in rules and adds
 * to them.
 */
export function mergeSection(user: string[] | undefined, builtin: string[]): string[] {
  if (!user) return builtin
  const inherited = user.includes(DEFAULTS)
  const own = user.filter((entry) => entry !== DEFAULTS)
  return inherited ? [...builtin, ...own] : own
}

/**
 * Resolves the auto mode sections from the plugin options.
 *
 * **The source is picked by the user.** `"cli"` reads the rules from the
 * installed Claude Code, `"builtin"` uses the copy on disk, and a path reads
 * a JSON file of the same shape.
 */
export function resolveAutoMode(options: Record<string, any> | undefined): ResolvedAutoMode {
  const raw = options?.autoMode ?? {}
  const source = raw.source === "cli" || raw.source === "builtin" ? raw.source : "cli"
  const base = source === "cli" ? cliSections() ?? builtinSections() : builtinSections()
  return {
    allow: mergeSection(raw.allow, base.allow),
    soft_deny: mergeSection(raw.soft_deny, base.soft_deny),
    hard_deny: mergeSection(raw.hard_deny, base.hard_deny),
    environment: mergeSection(raw.environment, base.environment),
    classifyAllShell: raw.classifyAllShell === true,
    ruleDetail: raw.ruleDetail === "full" || raw.ruleDetail === "titles" ? raw.ruleDetail : "compact",
  }
}
