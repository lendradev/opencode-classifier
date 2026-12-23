import { classifyByRules, matchRules, ruleIds } from "./rules.ts"
import { resolveAutoMode, type ResolvedAutoMode } from "./automode/sections.ts"
import { ruleName, ruleSlug } from "./consent.ts"
import type { Classification, Verdict } from "./types.ts"
import type { TranscriptTurn } from "./transcript.ts"

export const DEFAULT_RULES = ruleIds()

export interface ResolvedOptions {
  mode: "off" | "rules-only" | "rules+llm" | "llm"
  rules?: string[]
  model?: string
  autoMode: ResolvedAutoMode
  /**
   * What an answer that carries no verdict means.
   *
   * **"outage" by default.** The model was reached and it answered, but the
   * answer held no verdict - so the command was never judged. A judgement
   * that never happened is an outage, not a refusal, and the agent that gets
   * told "wait and try again" waits. The gateway can truncate a response
   * before the verdict arrives, and a truncated response is not the model's
   * opinion of the command.
   *
   * **"deny" blocks instead.** It is the fail-closed choice: an unjudged
   * command does not run. It is here for the machines where the classifier
   * should never let a command through, and it is what the plugin did before
   * the two were told apart.
   */
  unreadableAnswer: "outage" | "deny"
}

export function resolveOptions(options: Record<string, any> | undefined): ResolvedOptions {
  const raw = options ?? {}
  const mode =
    raw.mode === "off" || raw.mode === "rules+llm" || raw.mode === "llm" ? raw.mode : "rules-only"
  const llm = raw.llm ?? {}
  return {
    mode,
    rules: Array.isArray(raw.rules) ? raw.rules : undefined,
    model: typeof llm.model === "string" ? llm.model : undefined,
    autoMode: resolveAutoMode(raw),
    unreadableAnswer: llm.unreadableAnswer === "deny" ? "deny" : "outage",
  }
}

export interface LlmClassifier {
  classify: (
    command: string,
    cwd?: string,
    turns?: TranscriptTurn[],
    sessionID?: string,
    isAction?: boolean,
  ) => Promise<Classification>
}

/**
 * What the plugin does with an answer that carries no verdict.
 *
 * **"outage" is the default.** The model was reached and it answered, but
 * the answer held no verdict - so the command was never judged. A judgement
 * that never happened is an outage, not a refusal, and the agent that gets
 * told "wait and try again" waits. The gateway can truncate a response
 * before the verdict arrives, and a truncated response is not the model's
 * opinion of the command.
 *
 * **"deny" blocks instead.** It is the fail-closed choice: an unjudged
 * command does not run. It is here for the machines where the classifier
 * should never let a command through, and it is what the plugin did before
 * the two were told apart.
 */
export type UnreadableAnswer = "outage" | "deny"

export function denialMessage(command: string, result: Classification): string {
  const rule = result.rule ? ` (${result.rule})` : ""
  // **An outage is not a refusal.** The wording says the command was never
  // judged, so the agent waits and tries again instead of looking for a way
  // around a decision nobody made.
  if (result.unavailable) {
    return `opencode-classifier could not judge this command, so it was not run: ${result.reason}. Wait for the classifier to come back and try again. Command: ${command}`
  }
  return `Blocked by opencode-classifier${rule}: ${result.reason}. Command: ${command}`
}

export interface ClassifyInput {
  command: string
  cwd?: string
  /** The conversation the command sits in: the user's words and the agent's prose. */
  turns?: TranscriptTurn[]
  /** The session the command belongs to. Part of the cache key. */
  sessionID?: string
  /**
   * True when the thing judged is a tool call, not a shell command.
   *
   * **A tool call is described, not executed.** Its text is not a shell
   * command, so it is not split on the operators and it is judged as the
   * action it is.
   */
  isAction?: boolean
}

export interface Classifier {
  classify: (input: ClassifyInput) => Promise<Classification>
}

export function createClassifier(options: ResolvedOptions, llm?: LlmClassifier): Classifier {
  // **The categories the user's own words cannot clear.** The model answers
  // with a category name, and the hard deny section says which of those names
  // are boundaries - so a block the model named is marked hard when the
  // section holds it, and soft when it does not.
  //
  // **A category is matched in the forms it can arrive in.** The model writes
  // the title the rules are written in, and a title can carry a qualifier
  // after it - "Data Exfiltration [named+specifics]". The section holds the
  // bare name, so the qualifier is cut off before the comparison.
  const hardCategories = new Set<string>()
  for (const entry of options.autoMode.hard_deny) {
    const name = ruleName(entry)
    hardCategories.add(name.toLowerCase())
    hardCategories.add(ruleSlug(name))
  }

  const isHardCategory = (category: string | undefined): boolean => {
    if (!category) return false
    const name = ruleName(category)
    return hardCategories.has(name.toLowerCase()) || hardCategories.has(ruleSlug(name))
  }

  return {
    async classify(input) {
      if (options.mode === "off") return { verdict: "allow", reason: "classifier disabled" }

      // **In `llm` mode the rules do not run at all.** The model is the whole
      // judge. The deterministic rules were the strict part: they read a
      // pattern as a verdict, and a command that looked like a pattern got
      // stopped without anybody reading it.
      const byRule = options.mode === "llm" ? undefined : classifyByRules(input.command, options.rules)

      if (options.mode === "rules-only") return byRule!
      if (!llm) return byRule ?? { verdict: "deny", reason: "no classifier configured" }

      // **A hard rule that already denies ends it.** The deterministic rules
      // are exact, so the model has nothing to add, and asking it anyway
      // spends the whole rule set on a question that is already answered.
      //
      // **A soft rule does not end it.** A soft rule is a destructive
      // mistake the user's words can clear, and the model reads the
      // transcript and may see a reason the rule cannot.
      if (byRule?.verdict === "deny" && !byRule.soft) return byRule

      let byLlm: Classification
      try {
        byLlm = await llm.classify(input.command, input.cwd, input.turns, input.sessionID, input.isAction)
      } catch (error) {
        // **The model is unreachable, so the classifier cannot answer.** The
        // message says so in plain words, because the person reading it can
        // do something about it: wait, and try again. The command does not
        // run - an unjudged command is not an allowed command - but the
        // agent is told the reason, so it can wait and try again rather
        // than give up.
        //
        // **A rule that allowed the command does not allow it now.** The
        // rule said nothing dangerous, not that the command is safe; the
        // model that judges the rest never answered.
        //
        // **The answer is marked as an outage, not a judgement.** The flag
        // keeps the failure out of the cache and tells the agent that what
        // it is looking at is a missing classifier and not a refused
        // command - so it waits and tries again instead of looking for
        // another way around the block.
        const detail = error instanceof Error ? error.message : String(error)
        const reason = `The classifier is currently unavailable, so it could not judge this command. Please try again later. (${detail})`
        return { verdict: "deny", reason, unavailable: true, ...(byRule?.rule ? { rule: byRule.rule } : {}) }
      }

      if (!byRule) return byLlm
      // **An answer that never arrived ends it.** The model was reached and
      // it answered, but the answer carried no verdict - so the command was
      // never judged. That is an outage, and it stays one whatever the rules
      // found: a rule that found something soft does not become the reason
      // for a block that the model never made.
      if (byLlm.unavailable) return byLlm
      // **The model decides when the rules found nothing or found a soft
      // block.** A hard rule already ended it above, so what is left is a
      // command the model has to look at.
      if (byRule.verdict === "allow") return byLlm
      // **A soft rule and the model disagreeing.** The model saw the
      // transcript and the command, and it says the command is fine; the
      // rule saw a pattern. The model is the one that read the reason the
      // rule could not, so it decides - but the soft block stays soft, so
      // the user's words still clear it.
      if (byLlm.verdict === "allow") {
        return { verdict: "allow", reason: byLlm.reason, rule: byLlm.rule }
      }
      // **The model's block is hard when the hard deny section holds its
      // category.** A category the user left out of that section is a
      // mistake they are allowed to authorise, so their words clear it.
      const hard = isHardCategory(byLlm.rule)
      return {
        verdict: "deny",
        reason: byLlm.reason,
        rule: byLlm.rule,
        ...(hard ? { hard: true } : { soft: true }),
      }
    },
  }
}

export { classifyByRules, matchRules, ruleIds }
export type { Classification, Verdict }
