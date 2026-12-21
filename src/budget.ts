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
 */
export const MAX_TRANSCRIPT_CHARS = 100_000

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
 * Fits the transcript into the budget, keeping the newest messages.
 */
export function fitTranscript(messages: string[], budget = MAX_TRANSCRIPT_CHARS): BudgetResult {
  return shedToFit(messages, budget)
}
