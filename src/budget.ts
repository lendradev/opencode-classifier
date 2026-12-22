/**
 * The classifier's context budget.
 *
 * **The shape follows the reference implementation.** Its auto-mode context
 * has a ceiling, and when the request goes over it the reference sheds parts
 * of the context one at a time, checking the size again after each step,
 * rather than truncating everything at once. The newest messages survive to
 * the end, because those are the ones the agent is acting on.
 */

/**
 * The ceiling for the whole classifier context, in characters.
 *
 * **This is the reference implementation's number.** It covers the rules, the
 * environment, and the transcript together. When the rules alone are large,
 * the transcript is what gets shed - which is the right thing to shed,
 * because the transcript only carries intent and the rules carry the
 * judgement.
 */
export const MAX_CLASSIFIER_CONTEXT_CHARS = 256_000

/**
 * The ceiling for the transcript alone, in characters.
 *
 * **The transcript is bounded separately.** A long session should not eat the
 * whole budget that the rules and the environment need.
 *
 * **Ten thousand characters, not a hundred thousand.** The transcript is
 * context, not the question. Its job is to say what the user asked for, and
 * the newest messages do that. Every character of it is paid for on every
 * call that reaches the model, so a session that runs twenty commands pays
 * for the whole history twenty times. The reference implementation caps its
 * classifier context at 256 kilobytes in total and sheds history in halves;
 * the transcript is the part that gets shed first, and it is shed to a
 * fraction of the rules.
 */
export const MAX_TRANSCRIPT_CHARS = 10_000

/**
 * The ceiling for how many user messages are carried.
 *
 * **The messages are not independent evidence.** A user who asked the same
 * thing three times has said it once. Carrying the same request three times
 * costs three times the tokens and tells the classifier nothing new, so only
 * the newest few are kept.
 */
export const MAX_TRANSCRIPT_MESSAGES = 6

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
 * **The cap is on turns, not on characters alone.** The agent's prose and
 * the user's words are both carried, and both cost tokens on every call, so
 * the count of them is capped the same way the transcript is.
 */
export function fitTurns<T extends { text: string }>(
  turns: T[],
  budget = MAX_TRANSCRIPT_CHARS,
  maxMessages = MAX_TRANSCRIPT_MESSAGES,
): { turns: T[]; shed: number; withinBudget: boolean } {
  const trimmed = turns.length > maxMessages ? turns.slice(turns.length - maxMessages) : turns
  const result = shedToFit(
    trimmed.map((turn) => turn.text),
    budget,
  )
  // **The kept turns are the newest ones, by count.** The shed result says
  // how many messages survived, not which ones - two turns with the same
  // text are indistinguishable in it, and matching on the text would keep a
  // turn that was dropped and drop one that was kept.
  const keep = result.messages.length
  const keptTurns = keep >= trimmed.length ? trimmed : trimmed.slice(trimmed.length - keep)
  return { turns: keptTurns, shed: result.shed, withinBudget: result.withinBudget }
}
