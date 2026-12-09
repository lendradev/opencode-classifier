import { splitSegments } from "./rules.ts"

/**
 * Rules that cross a security boundary. User intent never clears these, matching
 * Claude Code's HARD BLOCK vocabulary.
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
