import { splitSegments } from "./rules.ts"
import type { TranscriptTurn } from "./transcript.ts"

/**
 * The rules that cross a security boundary. User intent never clears these.
 *
 * **The boundary is the auto mode section's, not a list written down here.**
 * The reference implementation ships its rules in two sections - HARD BLOCK and
 * SOFT BLOCK - and the user edits them. A rule that lives in the soft section is
 * a mistake the user is allowed to authorise, so a list kept here that still
 * calls it a boundary ignores the user's consent for a block they are allowed
 * to clear.
 *
 * **A name is never the deciding factor on its own.** The same name sits in
 * both sections for different acts - "Irreversible Local Destruction" is a soft
 * block when it is an overwrite of a plugin file and a hard block when it is a
 * wipe of a disk. So the source of the verdict decides: the rule engine's own
 * verdict for a rule it matched, and the hard deny section for a category the
 * model named.
 */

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
 * The names of the rules the user's own words cannot clear.
 *
 * **The list is the hard deny section.** The section is the boundary the
 * reference implementation draws, and the user's configuration of it is the
 * boundary this machine runs with. A rule the user moves out of it becomes
 * clearable, which is the point of having two sections.
 */
export function hardBlockNames(hardDeny: string[] | undefined): Set<string> {
  const names = new Set<string>()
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

/**
 * The affirmations that carry their own answer with them.
 *
 * **"yes" and "ya" are the same word in two languages.** A user who writes in
 * Indonesian says "ya", and a classifier that only knows the English word
 * reads it as no answer at all.
 */
const AFFIRMATION_STARTS = ["yes", "yeah", "yep", "ok", "okay", "sure", "ya", "iya", "betul", "benar"]

function isBareAffirmation(message: string): boolean {
  const cleaned = message
    .toLowerCase()
    .replace(/[.!?,;]+$/g, "")
    .trim()
  if (AFFIRMATIONS.has(cleaned)) return true
  // **An affirmation with the answer attached is still an affirmation.** The
  // user who answers a question with "yes, overwrite the plugin file" said
  // yes and said what they meant. Requiring the whole message to be one word
  // reads every such answer as no answer.
  const [, first] = cleaned.match(/^([a-z]+)\b/) ?? []
  if (!first) return false
  if (!AFFIRMATION_STARTS.includes(first)) return false
  // **The affirmation has to be the answer, not the middle of a sentence.**
  // "I said yes earlier but do not do it" is not consent.
  return /^(yes|yeah|yep|ok|okay|sure|ya|iya|betul|benar)\b[,.!]?\s+[^.]*$/i.test(cleaned)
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
 *
 * **A target is named by its file name too.** The user says "overwrite
 * index.js"; the command says `/home/lendra/.config/.../index.js`. The
 * message names the same file, and the file name is the part the user would
 * recognise - a user who says the name of the file they mean has said which
 * file they mean.
 */
export function hasExplicitConsent(command: string, userMessages: string[] | undefined): boolean {
  if (!userMessages?.length) return false

  const { program, specifics } = targets(command)
  if (!program) return false

  const programPattern = new RegExp(`\\b${escapeRegExp(program)}\\b`, "i")

  // **The file names of the targets.** A path's last segment is how the user
  // refers to it, and it is what the answer to a question carries.
  const fileNames = specifics
    .map((specific) => specific.split(/[/\\]/).pop() ?? "")
    .filter((name) => name.length > 0)

  for (const message of userMessages) {
    if (isBareAffirmation(message)) continue

    if (programPattern.test(message)) return true
    if (specifics.some((specific) => message.toLowerCase().includes(specific.toLowerCase()))) return true
    if (fileNames.some((name) => message.toLowerCase().includes(name.toLowerCase()))) return true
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
