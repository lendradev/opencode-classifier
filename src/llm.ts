import { buildPrompt, buildSystemPrompt, parseVerdict, SYSTEM_PROMPT } from "./prompt.ts"
import { cacheKey, type SemanticCache } from "./cache.ts"
import type { Classification } from "./types.ts"
import type { LlmClassifier } from "./classifier.ts"
import type { ResolvedAutoMode } from "./automode/sections.ts"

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

export function createOpencodeLlm(
  generate: GenerateText,
  model?: string,
  autoMode?: ResolvedAutoMode,
  cache?: SemanticCache,
): LlmClassifier {
  const ref = model ? parseModelRef(model) : undefined
  // The rules come from the auto mode sections. The prompt without them is the
  // framing alone, which is what the plugin used before the sections existed.
  const system = autoMode ? buildSystemPrompt(autoMode, autoMode.ruleDetail) : SYSTEM_PROMPT

  return {
    async classify(command: string, cwd?: string, userMessages?: string[]): Promise<Classification> {
      const context = userMessages?.join("\n") ?? ""
      // **The same command in the same context is judged once.** The cache
      // turns a repeated command into no call at all, which is where the
      // token budget is saved on a session that runs the same command twice.
      const key = cacheKey({
        command,
        cwd,
        context,
        model: ref ? `${ref.providerID}/${ref.id}` : "",
      })
      const cached = cache?.get(key)
      if (cached) return cached

      // **A command that is written almost the same way is judged the same
      // way.** The match is mechanical - the character pairs two commands
      // share - and it has to clear a high bar, because a wrong guess about
      // a dangerous command is the mistake this plugin exists to prevent.
      const similar = cache?.findSimilar(command, context)
      if (similar) {
        return {
          verdict: similar.verdict,
          reason: similar.reason,
          ...(similar.rule ? { rule: similar.rule } : {}),
        }
      }

      const result = await generate({
        prompt: `${system}\n\n${buildPrompt(command, cwd, userMessages)}`,
        ...(ref ? { model: ref } : {}),
      })
      const verdict = parseVerdict(result.text)
      cache?.set(key, { ...verdict, command, context })
      return verdict
    },
  }
}
