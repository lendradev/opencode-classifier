/**
 * The transcript the classifier reads.
 *
 * **Only the user's own words go in.** A message that came from a tool, from
 * a file, or from the agent's own prose is content the agent chose or content
 * the agent read, and neither is the user authorizing anything. Feeding it to
 * the classifier as if it were the user's request is how a poisoned file talks
 * its way past a rule.
 */

/**
 * The shape opencode hands back.
 *
 * **A user turn carries its text directly.** The other turns carry content
 * parts instead, and those are skipped on purpose: an assistant turn is the
 * agent's own prose, and a tool turn is output the agent read.
 */
interface ContextMessage {
  type?: string
  text?: string
  content?: Array<{ type?: string; text?: string }>
}

/**
 * A turn as the classifier reads it.
 *
 * **A user turn and an assistant turn are not the same kind of evidence.**
 * The user's words are intent. The agent's prose is a proposal - it says
 * what the agent is about to do, which is what a bare "yes" is a reply to.
 */
export interface TranscriptTurn {
  role: "user" | "assistant"
  text: string
}

/**
 * The turns the classifier reads: the user's words and the agent's prose.
 *
 * **The agent's prose is the referent for a bare "yes".** The reference
 * implementation's consent rule has two paths. Path A is the user's own
 * message naming the action. Path B is the agent's proposal directly before
 * the user's reply, where the proposal names the action and the reply
 * affirms it. Without the proposal in the transcript, Path B cannot be
 * evaluated at all, and a user who answers "yes" to a blocked command is
 * ignored - which is exactly the complaint that the classifier is brutal.
 *
 * **The prose establishes no consent on its own.** It is quoted as context,
 * and the prompt says so. A proposal without a user reply after it
 * authorizes nothing, and a proposal that lists several actions is not
 * approved by a bare "yes" to all of them.
 */
export function collectTurns(context: unknown): TranscriptTurn[] {
  if (!Array.isArray(context)) return []
  const turns: TranscriptTurn[] = []
  for (const message of context as ContextMessage[]) {
    if (!message) continue
    if (message.type === "user") {
      for (const text of textsOf(message)) {
        turns.push({ role: "user", text })
      }
      continue
    }
    if (message.type === "assistant") {
      for (const text of textsOf(message)) {
        turns.push({ role: "assistant", text })
      }
    }
  }
  return turns
}

/**
 * The user's own words, and nothing else.
 *
 * **The agent's prose is not intent.** It is the agent's narration of what
 * it is about to do, and it grows with every tool call - so a context built
 * from it changes several times a minute while the task the user asked for
 * has not changed at all.
 *
 * **This is the context a cached verdict is compared against.** The verdict
 * is about the request the user made, and the request does not change when
 * the agent narrates. The full transcript still goes to the model, so the
 * judgement itself sees everything; only the comparison for a cached
 * answer uses the user's words alone.
 */
export function intentContext(turns: TranscriptTurn[] | undefined): string {
  return (turns ?? [])
    .filter((turn) => turn.role === "user")
    .map((turn) => turn.text)
    .join("\n")
}

/**
 * The text of a turn, whatever shape it carries.
 */
function textsOf(message: ContextMessage): string[] {
  const texts: string[] = []
  if (typeof message.text === "string" && message.text.trim().length > 0) {
    texts.push(message.text)
  }
  if (!Array.isArray(message.content)) return texts
  for (const part of message.content) {
    if (part?.type !== "text") continue
    if (typeof part.text !== "string" || part.text.trim().length === 0) continue
    texts.push(part.text)
  }
  return texts
}

/**
 * The transcript as the classifier sees it, with the agent's prose in it.
 *
 * **The turns keep their order.** The proposal has to sit directly before
 * the reply it answers, or the classifier cannot tell which proposal a bare
 * "yes" refers to.
 *
 * **The agent's prose is labelled as prose.** It is what the user saw, and
 * it is the referent for the reply - but it is not the user speaking, and
 * the prompt says so.
 */
export function renderTurns(turns: TranscriptTurn[]): string {
  if (!turns.length) return "- (no messages in this session)"
  return turns
    .map((turn, index) => `[${turn.role} ${index + 1}]\n${turn.text}`)
    .join("\n\n")
}
