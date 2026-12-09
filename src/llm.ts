import { buildPrompt, parseVerdict, SYSTEM_PROMPT } from "./prompt.ts"
import type { Classification } from "./types.ts"
import type { LlmClassifier } from "./classifier.ts"

/**
 * Runs the classifier on an opencode model. The model is picked by the user and
 * reaches the plugin as a `provider/model` reference, optionally with a `#variant`
 * that selects the reasoning effort (for example `anthropic/claude-sonnet-5#medium`).
 */
export interface GenerateText {
  (input: { prompt: string; model?: { providerID: string; id: string; variant?: string } }): Promise<{ text: string }>
}

export function parseModelRef(
  reference: string,
): { providerID: string; id: string; variant?: string } {
  const providerEnd = reference.indexOf("/")
  if (providerEnd <= 0) throw new Error(`Invalid model reference: ${reference}`)

  const providerID = reference.slice(0, providerEnd)
  const variantStart = reference.indexOf("#", providerEnd + 1)
  const id = reference.slice(providerEnd + 1, variantStart === -1 ? undefined : variantStart)
  const variant = variantStart === -1 ? undefined : reference.slice(variantStart + 1)

  if (!id) throw new Error(`Invalid model reference: ${reference}`)

  return { providerID, id, ...(variant ? { variant } : {}) }
}

export function createOpencodeLlm(generate: GenerateText, model?: string): LlmClassifier {
  const ref = model ? parseModelRef(model) : undefined

  return {
    async classify(command: string, cwd?: string, userMessages?: string[]): Promise<Classification> {
      const result = await generate({
        prompt: `${SYSTEM_PROMPT}\n\n${buildPrompt(command, cwd, userMessages)}`,
        ...(ref ? { model: ref } : {}),
      })
      return parseVerdict(result.text)
    },
  }
}
