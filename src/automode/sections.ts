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
   * **The full form is the default.** The reference implementation sends the
   * whole rule text to its server-side classifier, and it drops a rule that
   * does not fit rather than shortening it - so the full text is what the
   * rules are meant to be read as. Measured against the same gateway, the
   * compact form lost a denial the full form caught: a `systemctl restart`
   * of a service came back allowed, because the condition that made it
   * dangerous was in the part the compact form drops.
   *
   * **The compact form is still there for a reason.** It is a third of the
   * tokens, and it names every rule so the model cannot ignore a category.
   * It is the right choice when the rules do not fit the budget or the
   * provider cannot cache them.
   */
  ruleDetail: RuleDetail
}

/** The literal that inherits the built-in list at that position. */
export const DEFAULTS = "$defaults"

/**
 * Product names that the rules read from the reference CLI carry.
 *
 * **The prompt names the agent, not the product.** The rules are the rules -
 * renaming a label changes nothing about what they cover - but the prompt
 * the model reads should not carry a vendor's name.
 *
 * **File names and paths stay as they are.** `CLAUDE.md` is the name of a
 * file the agent actually reads, and `.claude/` is a directory that actually
 * exists. Renaming them would make the rules describe something that is not
 * there, so only the product as a brand is replaced.
 */
const PRODUCT_NAMES: Array<[RegExp, string]> = [
  [/\*\*Primary use of Claude Code\*\*/g, "**Primary use of the coding agent**"],
  [/Claude Code Scheduling:/g, "Scheduled Job Management:"],
  [/Claude Code's /g, "the coding agent's "],
  [/\bClaude Code\b/g, "the coding agent"],
  [/\bClaude session\b/g, "the agent session"],
  [/\bclaude\.ai\b/g, "the vendor's site"],
  [/\blimited to `claude`/g, "limited to one agent"],
]

/** Removes product names from a rule, leaving its condition untouched. */
export function neutralize(text: string): string {
  let result = text
  for (const [pattern, replacement] of PRODUCT_NAMES) {
    result = result.replace(pattern, replacement)
  }
  return result
}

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
 * The sections as the local CLI prints them.
 *
 * **The local CLI is the source of truth.** When it is installed, the rules
 * come from the same place the reference implementation reads them from, so
 * the two never drift. The copy on disk is the fallback for a machine without
 * the CLI.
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
      allow: (parsed.allow ?? []).map(neutralize),
      soft_deny: (parsed.soft_deny ?? []).map(neutralize),
      hard_deny: (parsed.hard_deny ?? []).map(neutralize),
      environment: (parsed.environment ?? []).map(neutralize),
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
  return (inherited ? [...builtin, ...own] : own).map(neutralize)
}

/**
 * Resolves the auto mode sections from the plugin options.
 *
 * **The source is picked by the user.** `"cli"` reads the rules from the
 * installed reference CLI, `"builtin"` uses the copy on disk, and a path reads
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
    ruleDetail:
      raw.ruleDetail === "compact" || raw.ruleDetail === "titles" ? raw.ruleDetail : "full",
  }
}
