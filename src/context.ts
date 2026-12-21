import type { Classification } from "./types.ts"

/**
 * The classifier sends the session's user messages to the model.
 *
 * **The budget is what makes the classifier affordable.** The rules already
 * cost a fixed amount on every call, so the transcript is kept small: only
 * the newest messages survive, and the oldest ones are dropped first. A
 * million characters would be a quarter of a million tokens on every single
 * command, which is the one part of the plugin that can grow without bound.
 *
 * The default fits about five thousand tokens. A session that needs more than
 * that is a session where the newest messages are what matters anyway.
 */
export const MAX_CONTEXT_CHARS = 20_000

/**
 * Keeps the newest messages that fit the budget. The newest message is the one
 * the agent is most likely acting on, so it is never dropped.
 */
export function trimToBudget(messages: string[], budget = MAX_CONTEXT_CHARS): string[] {
  if (messages.length === 0) return []

  const kept: string[] = []
  let used = 0

  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    const cost = message.length + 1
    if (used + cost > budget && kept.length > 0) break
    kept.unshift(message)
    used += cost
  }

  return kept
}
