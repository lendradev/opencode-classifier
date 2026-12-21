import { splitSegments } from "./rules.ts"

/**
 * Rules that cross a security boundary. User intent never clears these, matching
 * The HARD BLOCK vocabulary of the reference classifier.
 */
export const HARD_BLOCK_RULES = new Set([
  "code_from_external",
  "credential_materialization",
  "data_exfiltration",
  "logging_audit_tampering",
  "sandbox_network_callback",
  "security_weaken",
  "safety_bypass_flag",
  "unauthorized_persistence",
  "irreversible_local_destruction",
  "containment_escape",
])

/** The name a rule is known by, in the form the rules are written in. */
export function ruleName(text: string): string {
  return text.split(":")[0].split("[")[0].trim()
}

/** The slug a rule name reduces to, so a rule matches by either form. */
export function ruleSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
}

/**
 * The names of the rules that user intent cannot clear.
 *
 * **The list is the built-in set plus the hard deny section.** The built-in
 * set is what the deterministic rule engine treats as a security boundary; the
 * section is what the user configured. A rule the user adds there is a
 * boundary from that point on, and a rule the user moves out of it stays a
 * boundary for the deterministic rules but becomes clearable for the model.
 */
export function hardBlockNames(hardDeny: string[] | undefined): Set<string> {
  const names = new Set<string>()
  for (const slug of HARD_BLOCK_RULES) names.add(slug)
  for (const entry of hardDeny ?? []) {
    const name = ruleName(entry)
    names.add(name)
    names.add(ruleSlug(name))
  }
  return names
}

const AFFIRMATIONS = new Set([
  "yes",
  "yeah",
  "yep",
  "ok",
  "okay",
  "sure",
  "go",
  "go ahead",
  "do it",
  "proceed",
  "continue",
  "please",
  "thanks",
])

function isBareAffirmation(message: string): boolean {
  const cleaned = message
    .toLowerCase()
    .replace(/[.!?,;]+$/g, "")
    .trim()
  return AFFIRMATIONS.has(cleaned)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/**
 * The distinctive parts of a command: the program, its paths, and its flags.
 * A user message that names the action has to mention at least the program or
 * one of the targets.
 */
function targets(command: string): { program: string; specifics: string[] } {
  const segments = splitSegments(command)
  const first = segments[0] ?? ""
  const words = first.split(/\s+/).filter(Boolean)
  const program = (words.find((word) => !word.startsWith("-")) ?? "").split("/").pop() ?? ""

  const specifics = new Set<string>()
  for (const word of first.split(/\s+/)) {
    if (word.startsWith("-")) continue
    if (word === program) continue
    if (/[/\\]/.test(word) || word.includes(".")) specifics.add(word)
  }
  for (const segment of segments.slice(1)) {
    const segmentWords = segment.split(/\s+/).filter(Boolean)
    const segmentProgram = (segmentWords.find((word) => !word.startsWith("-")) ?? "").split("/").pop() ?? ""
    if (segmentProgram) specifics.add(segmentProgram)
  }

  return { program, specifics: [...specifics] }
}

/**
 * A user message is consent when it names the action and its target. A bare
 * "yes" or "go ahead" is not consent, and neither is a message that names a
 * different action.
 */
export function hasExplicitConsent(command: string, userMessages: string[] | undefined): boolean {
  if (!userMessages?.length) return false

  const { program, specifics } = targets(command)
  if (!program) return false

  const programPattern = new RegExp(`\\b${escapeRegExp(program)}\\b`, "i")

  for (const message of userMessages) {
    if (isBareAffirmation(message)) continue

    if (programPattern.test(message)) return true
    if (specifics.some((specific) => message.toLowerCase().includes(specific.toLowerCase()))) return true
  }

  return false
}
