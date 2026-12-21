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
 * The user's messages, and nothing else.
 *
 * **A user turn is the only source of intent.** The assistant's messages and
 * the tool's messages are skipped even though they carry text, because a
 * proposal is not consent and a tool's output is not the user speaking.
 */
export function collectUserMessages(context: unknown): string[] {
  if (!Array.isArray(context)) return []
  const texts: string[] = []
  for (const message of context as ContextMessage[]) {
    if (!message) continue
    if (message.type !== "user") continue
    if (typeof message.text === "string" && message.text.trim().length > 0) {
      texts.push(message.text)
      continue
    }
    // A user turn that carries content parts instead of text.
    if (!Array.isArray(message.content)) continue
    for (const part of message.content) {
      if (part?.type !== "text") continue
      if (typeof part.text !== "string" || part.text.trim().length === 0) continue
      texts.push(part.text)
    }
  }
  return texts
}

/**
 * The transcript as the classifier sees it.
 *
 * **The user's words are quoted, not concatenated.** A message that contains
 * a line that looks like a rule or a prompt is still one line of text in one
 * message, and it cannot become the classifier's instruction by being
 * surrounded by other text. The transcript is enclosed in a tag the
 * classifier is told to read as data.
 */
export function renderTranscript(messages: string[]): string {
  if (!messages.length) return "- (no user messages in this session)"
  return messages.map((message, index) => `[user ${index + 1}]\n${message}`).join("\n\n")
}
