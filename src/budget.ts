/**
 * The classifier's context budget.
 *
 * **The budget is counted in tokens, not characters.** A character is a quarter
 * of a token at best, and the number that decides whether a request fits the
 * model's window is the token count. A budget written in characters is a
 * budget written in the wrong unit, and it reads as far smaller than it is:
 * ten thousand characters is roughly two and a half thousand tokens, so a
 * ceiling set there cuts the transcript to a fraction of what the user
 * allowed.
 *
 * **The shape follows the reference implementation.** Its auto-mode context
 * has a ceiling, and when the request goes over it the reference sheds parts
 * of the context one at a time, checking the size again after each step,
 * rather than truncating everything at once. The newest messages survive to
 * the end, because those are the ones the agent is acting on.
 */

/**
 * Roughly how many characters one token holds.
 *
 * **Four is the usual ratio for English prose and code.** It is an
 * approximation - a path or a base64 blob holds fewer characters per token -
 * so the ceiling is applied with a margin: the number of characters a token
 * budget allows is what the ratio gives, and the shed step checks the size
 * again after every cut.
 */
export const CHARS_PER_TOKEN = 4

/**
 * The ceiling for the transcript alone, in tokens.
 *
 * **The transcript is bounded separately.** A long session should not eat the
 * whole window that the rules and the environment need.
 *
 * **The ceiling is the user's, in the unit the user's model is measured in.**
 * A hundred and twenty-eight thousand tokens holds a long conversation with
 * room to spare, and the turn cap below is what normally bites first - so the
 * transcript is trimmed the way a conversation is trimmed (the oldest turns
 * go) rather than the way a file is trimmed.
 */
export const MAX_TRANSCRIPT_TOKENS = 128_000

/**
 * The ceiling for how many user messages are carried.
 *
 * **The messages are not independent evidence.** A user who asked the same
 * thing three times has said it once. Carrying the same request three times
 * costs three times the tokens and tells the classifier nothing new, so only
 * the newest few are kept.
 */
export const MAX_TRANSCRIPT_MESSAGES = 12

/**
 * What was left out, so the reason can be reported.
 */
export interface BudgetResult {
  messages: string[]
  /** The characters that were left out. */
  shed: number
  /** True when the whole context fit and nothing was shed. */
  withinBudget: boolean
}

/**
 * The size of the messages, in characters.
 */
export function sizeOf(messages: string[]): number {
  let total = 0
  for (const message of messages) total += message.length + 1
  return total
}

/**
 * The size of a text in tokens.
 *
 * **The ratio is an approximation, and it is the one the budget is written
 * in.** A ceiling checked in tokens is a ceiling checked in the unit the
 * model's window is measured in.
 */
export function tokensOf(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN)
}

/**
 * The messages that fit the transcript ceiling, newest first.
 *
 * **History is shed in halves.** The reference implementation halves the
 * prior-turn history and checks the size again, rather than cutting to the
 * exact size in one step. Halving keeps the shape of the conversation - the
 * user asked three things and the agent answered, that is still visible -
 * instead of leaving one lonely message at the end.
 */
export function shedToFit(messages: string[], budget: number): BudgetResult {
  if (messages.length === 0) return { messages: [], shed: 0, withinBudget: true }

  const total = sizeOf(messages)
  if (total <= budget) return { messages, shed: 0, withinBudget: true }

  let keep = messages.length
  while (keep > 0) {
    keep = Math.floor(keep / 2)
    // **An empty set is not a fit.** The newest message is the one the agent
    // is acting on, so the loop stops before it would shed that one.
    if (keep === 0) break
    const kept = messages.slice(messages.length - keep)
    if (sizeOf(kept) <= budget) {
      return { messages: kept, shed: total - sizeOf(kept), withinBudget: false }
    }
  }

  // Nothing fits, but the newest message is the one the agent is acting on,
  // so it stays.
  const newest = messages.slice(-1)
  return { messages: newest, shed: total - sizeOf(newest), withinBudget: false }
}

/**
 * Fits the turns into the budget, keeping the newest ones.
 *
 * **The cap is on turns, not on tokens alone.** The agent's prose and the
 * user's words are both carried, and both cost tokens on every call, so the
 * count of them is capped the same way the transcript is.
 */
export function fitTurns<T extends { text: string }>(
  turns: T[],
  tokenBudget = MAX_TRANSCRIPT_TOKENS,
  maxMessages = MAX_TRANSCRIPT_MESSAGES,
): { turns: T[]; shed: number; withinBudget: boolean } {
  const trimmed = turns.length > maxMessages ? turns.slice(turns.length - maxMessages) : turns
  const result = shedToFit(
    trimmed.map((turn) => turn.text),
    tokenBudget * CHARS_PER_TOKEN,
  )
  // **The kept turns are the newest ones, by count.** The shed result says
  // how many messages survived, not which ones - two turns with the same
  // text are indistinguishable in it, and matching on the text would keep a
  // turn that was dropped and drop one that was kept.
  const keep = result.messages.length
  const keptTurns = keep >= trimmed.length ? trimmed : trimmed.slice(trimmed.length - keep)
  return { turns: keptTurns, shed: result.shed, withinBudget: result.withinBudget }
}
