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
 * The shape of a tool part inside an assistant turn.
 *
 * **A question tool's result is the user answering.** The agent asked, and
 * the answer came back through the tool - so the answer is the user speaking
 * even though it never became a user message. A turn that carries it is the
 * only place the answer exists, so it is read from there.
 */
interface ToolPart {
  type?: string
  name?: string
  state?: {
    status?: string
    input?: { questions?: Array<{ question?: string; header?: string }> }
    content?: Array<{ type?: string; text?: string }>
    metadata?: { answers?: unknown }
  }
}

/**
 * The question the agent asked, in the agent's own words.
 *
 * **The question is the proposal.** A bare "yes" is a reply to something,
 * and the question is what it replies to - so the question sits in the
 * transcript as the agent's prose, right before the answer.
 */
function questionText(part: ToolPart): string | undefined {
  const questions = part.state?.input?.questions
  if (!Array.isArray(questions) || questions.length === 0) return undefined
  const text = questions
    .map((entry) => entry.question ?? entry.header ?? "")
    .filter((entry) => entry.length > 0)
    .join("\n")
  return text.length > 0 ? text : undefined
}

/** The answer to a question, as the user gave it. */
function answerText(part: ToolPart): string | undefined {
  const answers = part.state?.metadata?.answers
  if (!Array.isArray(answers) || answers.length === 0) return undefined
  const text = answers
    .map((answer) => (typeof answer === "string" ? answer : ""))
    .filter((answer) => answer.length > 0)
    .join(", ")
  if (text.length === 0) return undefined
  return text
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
      // **The answer to a question the agent asked is the user speaking.**
      // The agent asked and the user answered; the answer came back through
      // the tool rather than as a message, so a transcript that only reads
      // user messages never sees it - and a user who approved an action in
      // a question is then ignored by the very classifier meant to honour
      // that approval.
      //
      // **The question is the proposal.** A bare "yes" answers something, and
      // the question is what it answers - so the question sits in the
      // transcript as the agent's prose, directly before the answer.
      for (const part of (message as { content?: ToolPart[] }).content ?? []) {
        if (part?.type !== "tool") continue
        if (part.name !== "question") continue
        const question = questionText(part)
        if (question) turns.push({ role: "assistant", text: question })
        const answer = answerText(part)
        if (answer) turns.push({ role: "user", text: answer })
      }
    }
  }
  return turns
}

/**
 * The request the agent is working on right now.
 *
 * **The newest user message is the request.** Everything before it is the
 * history of how the session got here, and it changes with every message -
 * which makes it a bad cache key: a key built from all of it misses every
 * time the user says anything, so a verdict the plugin already paid for is
 * paid for again.
 *
 * **The request is stable for the whole task.** The user asked for one thing
 * and the agent works on it across twenty tool calls; the request does not
 * move while the agent narrates, so the verdicts the plugin settles during
 * that task can be reused.
 *
 * **It is the user's own words.** The agent's prose is not intent, and it
 * changes every time the agent narrates something - so a context built from
 * it would change too, and the cache would never hit.
 *
 * **It is what a near match is compared against too.** Two commands judged
 * under the same request are the same kind of act, and two commands judged
 * under different requests are not - even when they are written the same way.
 */
export function requestContext(turns: TranscriptTurn[] | undefined): string {
  const users = (turns ?? []).filter((turn) => turn.role === "user")
  return users.at(-1)?.text.trim() ?? ""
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
