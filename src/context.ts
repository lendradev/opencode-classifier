import type { Classification } from "./types.ts"

/**
 * The classifier sends the session's user messages to the model. The model can
 * take a 1M token context, but the plugin keeps its own budget so a long
 * session cannot outgrow the window and so the classifier's prompt stays cheap.
 * The classifier is the only part that grows with the session, so the budget
 * belongs here.
 */
export const MAX_CONTEXT_CHARS = 1_000_000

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
