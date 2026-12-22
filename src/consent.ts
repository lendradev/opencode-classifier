import { splitSegments } from "./rules.ts"
import type { TranscriptTurn } from "./transcript.ts"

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

/**
 * Whether a rule is one the user's own words cannot clear.
 *
 * **The rule arrives in the form the model wrote it.** The model answers
 * with the rule's title - "Irreversible Local Destruction" - while the
 * built-in list holds the slug - "irreversible_local_destruction". A set
 * that holds only one of the two says no to a boundary that is there, so a
 * hard block looks clearable and the user's words can wave a security
 * boundary through.
 *
 * **Both forms are checked.** The title is reduced to a slug and both are
 * looked for, so the rule is recognised however it was written.
 */
export function isHardBlock(names: Set<string>, rule: string | undefined): boolean {
  if (!rule) return false
  if (names.has(rule)) return true
  return names.has(ruleSlug(ruleName(rule)))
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
    // **A word with a separator in it is a name.** `prod-deploy`,
    // `origin/prod-deploy` and `.env.local` identify a target; `push` and
    // `build` are verbs that could be any target. The reference
    // implementation's "must name" slot is the parameter that makes the
    // action dangerous - a branch, a path, a host - and that is the word
    // with a separator in it.
    if (/[/\\]/.test(word) || word.includes(".") || word.includes("-") || word.includes("_")) {
      specifics.add(word)
    }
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

/**
 * The consent the conversation carries, over both paths.
 *
 * **Path A is the user's own message naming the action.** Path B is the
 * agent's proposal directly before the user's reply, where the proposal
 * names the action and the reply affirms it. The reference implementation
 * has both, and without Path B a user who answers "yes" to a blocked
 * command is ignored - which is what makes a classifier feel brutal.
 *
 * **Path B needs the proposal to sit directly before the reply.** A reply
 * that answers an earlier proposal is answering something else, and a
 * proposal with no reply after it authorizes nothing.
 */
export function hasConsent(command: string, conversation: TranscriptTurn[] | undefined): boolean {
  if (!conversation?.length) return false
  const userTexts = conversation.filter((turn) => turn.role === "user").map((turn) => turn.text)
  if (hasExplicitConsent(command, userTexts)) return true
  return hasProposalConsent(command, conversation)
}

/**
 * Path B: the agent proposed it, the user affirmed it.
 *
 * **The proposal has to name the action.** A bare "yes" after a proposal
 * that did not name the command is a reply to something else, and clearing
 * a block on it would let any "yes" clear any block.
 */
function hasProposalConsent(command: string, conversation: TranscriptTurn[]): boolean {
  const { program, specifics } = targets(command)
  if (!program) return false
  const programPattern = new RegExp(`\\b${escapeRegExp(program)}\\b`, "i")

  for (let index = conversation.length - 1; index >= 0; index--) {
    const turn = conversation[index]
    if (turn.role !== "user") continue
    if (!isBareAffirmation(turn.text)) continue

    // **The proposal directly before the reply.** The turn before the
    // user's reply is the agent's prose that the reply answers.
    const proposal = conversation[index - 1]
    if (!proposal || proposal.role !== "assistant") return false

    // **The proposal names the action.** Naming the program is one way to
    // do it, and naming the target it acts on is the other - the reference
    // implementation's "must name" slot is the parameter that makes the
    // action dangerous, and for a push that is the branch, not the verb.
    if (programPattern.test(proposal.text)) return true
    if (specifics.some((specific) => proposal.text.toLowerCase().includes(specific.toLowerCase()))) return true
    return false
  }
  return false
}
