/**
 * Permission rules in the shape people already know.
 *
 * **The syntax is the familiar one.** A rule is `Tool(specifier)`, and the
 * specifier is a glob: `Bash(npm run build)`, `Edit(docs/**)`, `Read(~/.zshrc)`.
 * A rule with no specifier matches every resource of that tool.
 *
 * The rules become opencode's own ruleset: `{ action, resource, effect }`.
 */
export type Effect = "allow" | "ask" | "deny"

export interface PermissionRule {
  action: string
  resource: string
  effect: Effect
}

/** The tool names the rule syntax is written in. */
const TOOL_ACTIONS: Record<string, string> = {
  bash: "shell",
  shell: "shell",
  read: "read",
  edit: "edit",
  write: "write",
  webfetch: "webfetch",
  websearch: "websearch",
  grep: "grep",
  glob: "glob",
  list: "glob",
  patch: "edit",
  notebookedit: "edit",
  todowrite: "question",
  question: "question",
  task: "subagent",
  agent: "subagent",
}

/** A rule as written in config, before it is resolved. */
export type RawRule = string | { action: string; resource?: string; effect: Effect }

const RULE_RE = /^([A-Za-z_][A-Za-z0-9_]*)\s*(?:\((.*)\))?$/

/**
 * Parses one rule.
 *
 * **A rule that names no known tool is dropped.** A typo in a permission rule
 * would otherwise sit in the config looking like it did something.
 */
export function parseRule(raw: RawRule): PermissionRule | undefined {
  if (typeof raw !== "string") {
    const action = TOOL_ACTIONS[raw.action?.toLowerCase() ?? ""]
    if (!action) return undefined
    return { action, resource: raw.resource ?? "*", effect: raw.effect }
  }
  const match = RULE_RE.exec(raw.trim())
  if (!match) return undefined
  const name = match[1].toLowerCase()
  const action = TOOL_ACTIONS[name]
  if (!action) return undefined
  const resource = match[2]?.trim()
  return { action, resource: resource && resource.length > 0 ? resource : "*", effect: "ask" }
}

/**
 * Parses a list of rules.
 *
 * **The effect comes from where the rule sits.** A rule in `allow` is allowed,
 * one in `deny` is denied, one in `ask` always prompts.
 */
export function parseRules(raw: RawRule[] | undefined, effect: Effect): PermissionRule[] {
  if (!Array.isArray(raw)) return []
  const rules: PermissionRule[] = []
  for (const entry of raw) {
    const parsed = parseRule(entry)
    if (!parsed) continue
    rules.push({ ...parsed, effect })
  }
  return rules
}

/**
 * The ruleset for a set of rule lists.
 *
 * **Deny comes before ask, and ask before allow.** opencode combines the
 * effects under `deny > ask > allow`, so the order here does not decide the
 * outcome; it only decides which rule the user sees.
 */
export function buildRuleset(input: {
  allow?: RawRule[]
  deny?: RawRule[]
  ask?: RawRule[]
}): PermissionRule[] {
  return [
    ...parseRules(input.deny, "deny"),
    ...parseRules(input.ask, "ask"),
    ...parseRules(input.allow, "allow"),
  ]
}
