import { buildActionPrompt, buildPrompt, buildSystemPrompt, hasVerdict, parseVerdict, SYSTEM_PROMPT } from "./prompt.ts"
import { commandKey } from "./command.ts"
import { cacheKey, normalize, type SemanticCache } from "./cache.ts"
import type { Classification } from "./types.ts"
import type { LlmClassifier, UnreadableAnswer } from "./classifier.ts"
import type { TranscriptTurn } from "./transcript.ts"
import { requestContext } from "./transcript.ts"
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
  unreadableAnswer: UnreadableAnswer = "outage",
): LlmClassifier {
  const ref = model ? parseModelRef(model) : undefined
  // The rules come from the auto mode sections. The prompt without them is the
  // framing alone, which is what the plugin used before the sections existed.
  const system = autoMode ? buildSystemPrompt(autoMode, autoMode.ruleDetail) : SYSTEM_PROMPT

  return {
    async classify(
      command: string,
      cwd?: string,
      turns?: TranscriptTurn[],
      sessionID?: string,
      isAction = false,
    ): Promise<Classification> {
      // **The request is what the cache is keyed on.** The user's newest
      // message is what the command in front of the classifier is for, and it
      // does not move while the agent works on it - so the verdicts the
      // plugin settles during one task can be reused for the rest of it.
      //
      // **The whole transcript still goes to the model.** The judgement reads
      // the conversation in full; only the comparison for a cached answer
      // uses the request, because a context built from the transcript changes
      // every time the agent narrates something and the cache would never
      // hit.
      const request = requestContext(turns)
      // **The same command in the same request is judged once.** The cache
      // turns a repeated command into no call at all, which is where the
      // token budget is saved on a session that runs the same command twice.
      // **The session is part of the key.** A verdict reached in one session
      // is about that session's conversation, and reusing it in another one
      // carries an answer the user never gave there.
      // **The command is normalized before it becomes a key.** The two
      // hooks reach the same command in two shapes, and a key that does not
      // match both is a key that misses half the time.
      //
      // **An action is keyed as it is written.** A tool call's description is
      // not a shell command, and splitting it on the operators would cut a
      // written file's content into pieces that key differently.
      const shaped = isAction ? normalize(command) : commandKey(command)
      const key = cacheKey({
        command: shaped,
        cwd,
        sessionID,
        context: request,
        model: ref ? `${ref.providerID}/${ref.id}` : "",
      })
      const cached = cache?.get(key)
      if (cached) {
        return {
          verdict: cached.verdict,
          reason: cached.reason,
          ...(cached.rule ? { rule: cached.rule } : {}),
          cached: true,
        }
      }
      // **A command that is written almost the same way is judged the same
      // way.** The match is mechanical - the character pairs two commands
      // share - and it has to clear a high bar, because a wrong guess about
      // a dangerous command is the mistake this plugin exists to prevent.
      //
      // **A denial is never carried over by similarity.** A denial says
      // "this command is dangerous", and a similar command is a different
      // command: it may rename the file instead of reading it, or write it
      // somewhere else. Only an allowance may be carried over, because an
      // allowance that turns out to be wrong costs one more judgement, while
      // a wrong denial stops work the user asked for.
      const similar = cache?.findSimilar(shaped, request, sessionID)
      if (similar && similar.verdict === "allow") {
        return {
          verdict: similar.verdict,
          reason: similar.reason,
          ...(similar.rule ? { rule: similar.rule } : {}),
          cached: true,
        }
      }

      const result = await generate({
        prompt: `${system}\n\n${isAction ? buildActionPrompt(command, turns) : buildPrompt(command, cwd, turns)}`,
        ...(ref ? { model: ref } : {}),
      })
      // **An answer with no verdict in it is not a refusal.** The model was
      // reached and it answered - but the answer carried no verdict, so the
      // command was never judged. That is an outage: it is not cached, it
      // gets its own counter, and the agent is told to wait and try again.
      //
      // **The machine can be told to block instead.** `llm.unreadableAnswer`
      // is the fail-closed choice for a machine where an unjudged command
      // must not run; the default is the outage, because a response the
      // gateway truncated is not the model's opinion of the command.
      if (!hasVerdict(result.text)) {
        const reason = "the classifier's answer carried no verdict, so the command was never judged"
        if (unreadableAnswer === "deny") {
          return { verdict: "deny", reason: "the classifier did not return a verdict, so the command was not cleared" }
        }
        return { verdict: "deny", reason, unavailable: true }
      }
      const verdict = parseVerdict(result.text)
      cache?.set(key, { ...verdict, command: shaped, context: request, sessionID })
      return verdict
    },
  }
}
