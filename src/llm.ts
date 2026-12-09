import { buildPrompt, parseVerdict, SYSTEM_PROMPT } from "./prompt.ts"
import type { Classification } from "./types.ts"
import type { LlmClassifier } from "./classifier.ts"

export interface HttpLlmOptions {
  model: string
  baseURL: string
  apiKey: string
}

/**
 * Talks to an OpenAI-compatible chat completions endpoint. opencode's own
 * providers are reachable this way, so a classifier can run on the same
 * provider the agent already uses.
 */
export function createHttpLlm(options: HttpLlmOptions): LlmClassifier {
  return {
    async classify(command: string, cwd?: string): Promise<Classification> {
      const response = await fetch(`${options.baseURL.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${options.apiKey}`,
        },
        body: JSON.stringify({
          model: options.model,
          max_tokens: 256,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: buildPrompt(command, cwd) },
          ],
        }),
      })

      if (!response.ok) {
        throw new Error(`classifier request failed with status ${response.status}`)
      }

      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>
      }
      const text = payload.choices?.[0]?.message?.content ?? ""
      return parseVerdict(text)
    },
  }
}
