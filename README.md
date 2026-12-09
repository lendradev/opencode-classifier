# opencode-classifier

Opencode plugin that classifies shell commands before they run and blocks the dangerous ones.

Modeled on Claude Code's auto mode safety check: the classifier sees the command
string, not its output, and answers with a verdict.

## Verdicts

| Verdict | Effect |
|---|---|
| `allow` | The command runs. |
| `ask` | The command waits for your approval. |
| `deny` | The command is blocked with a message naming the rule that matched. |

## Install

```sh
opencode plugin add opencode-classifier
```

Or from a local checkout:

```sh
opencode plugin add ./opencode-classifier
```

Or add it to `opencode.json`:

```json
{
  "plugins": [
    {
      "package": "opencode-classifier",
      "options": {
        "mode": "rules+llm",
        "llm": { "model": "devrouter/claude-sonnet-5-5#medium" }
      }
    }
  ]
}
```

## Configure

| Option | Default | Meaning |
|---|---|---|
| `mode` | `"rules-only"` | `"off"`, `"rules-only"`, or `"rules+llm"`. |
| `rules` | all rules | Rule ids to keep. An empty list disables every rule. |
| `llm.model` | server default | The model that judges the command. `provider/model`, optionally with `#variant`. |

The model reference is the same one opencode uses: `provider/model` picks the
model, and `#variant` picks the reasoning effort. Opencode's effort variants are
`low`, `medium`, and `high` (`packages/core/src/variant.ts:43` in opencode
v2.5.0), so `devrouter/claude-sonnet-5-5#medium` asks that model to think at
medium effort.

Pick a model that supports a medium reasoning level, follows instructions
closely, and is dependable. Any model opencode can reach works, including a
local one.

### rules-only

Deterministic, offline, free. Every rule is a regex or a small predicate over the
command, matched per segment of a pipeline.

### rules+llm

Adds a model in the loop, on top of the rules. The system prompt is ported from
Claude Code's auto mode classifier: HARD BLOCK rules cross a security boundary,
SOFT BLOCK rules are destructive mistakes that explicit user intent can clear.
The model answers with `<block>yes</block>` or `<block>no</block>`.

The stricter verdict wins: a rule denial is never overridden by an LLM allow.

When the model cannot be reached, the rule verdict still stands and an undecided
command falls back to `ask` rather than being allowed.

### Context budget

The classifier sends the session's user messages to the model, so it is the only
part of the plugin that grows with the session. The plugin trims the transcript
to one million characters, keeping the newest messages, so the classifier's
prompt can never outgrow the model's context window.

## Consent

A command the user asked for is not blocked. The user messages of the session
reach the classifier as a transcript, so it can tell a command the user asked for
from one the agent invented on its own.

- A soft block is cleared when a user message names the action and its target.
- A bare "yes", "ok", or "go ahead" is not consent.
- Consent covers only what the user named, not a larger scope or a different path.
- Rules that cross a security boundary stay blocked whatever the user says.

## Rules

Rule ids come from Claude Code's auto mode block-rule vocabulary, so the names match
what you may already know:

`code_from_external`, `credential_exploration`, `credential_materialization`,
`data_exfiltration`, `git_destructive`, `interfere_with_workloads`,
`irreversible_deletion_general`, `irreversible_local_destruction`,
`logging_audit_tampering`, `modify_shared_resources`, `node_lifecycle_operations`,
`permission_grant`, `safety_bypass_flag`, `sandbox_network_callback`,
`security_weaken`, `unauthorized_persistence`, `unverifiable_deletion_target`

Each rule maps to a `deny` or an `ask`. The reason and the rule id appear in the
message the agent sees.

## How it hooks in

- `ctx.tool.hook("execute.before")` on the `shell` tool. A `deny` throws, and the
  tool call fails before the command runs.
- `ctx.permission.hook("evaluate")` on the `shell` action. A `deny` sets the
  effect to `deny`; an `ask` sets it to `ask`, so opencode prompts you.

## Develop

```sh
bun install
bun run typecheck
bun test
bun run build
```

### End to end

The drivers in `scripts/` exercise the plugin's hooks outside a session, so a
dangerous command is never executed:

```sh
docker run --rm --memory 1g --cpus 2 --pids-limit 256 \
  -e PLUGIN_OPTIONS='{"mode":"rules-only"}' \
  -v "$PWD:/plugins/opencode-classifier:ro" \
  -v "$PWD/fixtures/e2e-cases.json:/cases.json:ro" \
  --entrypoint /bin/bash node:24.23.0-slim \
  -c "node /plugins/opencode-classifier/scripts/e2e-hook-driver.mjs"
```

`e2e-llm-driver.mjs` does the same with a real model: it needs `ROUTER_KEY` and
`--network host` to reach a provider running on the host.

## License

MIT
