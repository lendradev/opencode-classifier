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
  "plugins": ["./path/to/opencode-classifier"]
}
```

## Configure

```json
{
  "plugins": [
    {
      "package": "opencode-classifier",
      "options": {
        "mode": "rules+llm",
        "llm": {
          "model": "anthropic/claude-sonnet-5#medium"
        }
      }
    }
  ]
}
```

| Option | Default | Meaning |
|---|---|---|
| `mode` | `"rules-only"` | `"off"`, `"rules-only"`, or `"rules+llm"`. |
| `rules` | all rules | Rule ids to keep. An empty list disables every rule. |
| `llm.model` | server default | The model that judges the command. `provider/model`, optionally with `#variant`. |

The model reference is the same one opencode uses: `provider/model` picks the
model, and `#variant` picks the reasoning effort. Opencode's effort variants are
`low`, `medium`, and `high` (`packages/core/src/variant.ts:43` in opencode
v2.5.0), so `anthropic/claude-sonnet-5#medium` asks that model to think at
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

When the model cannot be reached, the command falls back to `ask` rather than being
allowed.

## Rules

Rule ids come from Claude Code's auto mode block-rule vocabulary, so the names match
what you may already know:

`code_from_external`, `credential_exploration`, `credential_materialization`,
`data_exfiltration`, `git_destructive`, `interfere_with_workloads`,
`irreversible_local_destruction`, `logging_audit_tampering`,
`modify_shared_resources`, `node_lifecycle_operations`, `permission_grant`,
`safety_bypass_flag`, `sandbox_network_callback`, `security_weaken`,
`unauthorized_persistence`, `unverifiable_deletion_target`

Each rule maps to a `deny` or an `ask`. The reason and the rule id appear in the
message the agent sees.

## How it hooks in

- `tool.execute.before` on the `shell` tool. A `deny` throws, and the tool call
  fails before the command runs.
- `permission.evaluate` on the `shell` action. A `deny` sets the effect to `deny`;
  an `ask` sets it to `ask`, so opencode prompts you.

## Develop

```sh
bun install
bun run typecheck
bun test
bun run build
```

## License

MIT
