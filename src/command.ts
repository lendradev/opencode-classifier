/**
 * The identity of a command, across the shapes it arrives in.
 *
 * **The same act reaches the plugin in two forms.** The tool hook gets the
 * command as the agent wrote it - `cd /srv && ls`. The permission hook gets
 * the parts the shell parser split out of it - `cd /srv` and `ls`. They are
 * one act, and they have to land on one key, or the model is asked about
 * one command twice and the second answer is paid for in full.
 */

/**
 * Splits a command into the parts an operator separates.
 *
 * **A chain is more than one command.** `cd /srv && ls` is two commands, and
 * `ls` decides what the whole thing does. The split respects quotes, so a
 * semicolon inside a string is not an operator.
 */
function splitTopLevel(command: string): string[] | undefined {
  const parts: string[] = []
  let current = ""
  let quote: string | undefined
  for (let index = 0; index < command.length; index++) {
    const character = command[index]
    if (quote) {
      current += character
      if (character === quote) quote = undefined
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
      current += character
      continue
    }
    if (character === "&" || character === "|" || character === ";") {
      const next = command[index + 1]
      // A doubled operator is one operator.
      if ((character === "&" && next === "&") || (character === "|" && next === "|")) {
        parts.push(current)
        current = ""
        index++
        continue
      }
      parts.push(current)
      current = ""
      continue
    }
    current += character
  }
  parts.push(current)
  return parts.map((part) => part.trim()).filter((part) => part.length > 0)
}

/**
 * The key a command is remembered under, whatever shape it arrives in.
 *
 * **The key is the set of parts, in order.** Splitting both shapes the same
 * way and joining the parts with a separator makes the two shapes produce
 * the same key, so the second hook finds the verdict the first one paid for.
 */
export function commandKey(command: string): string {
  const parts = splitTopLevel(command.trim())
  if (!parts || parts.length === 0) return command.trim()
  return parts.map((part) => part.replace(/\s+/g, " ").trim()).join(" | ")
}
