# opencode-classifier

Opencode plugin that classifies shell commands before they run and blocks the dangerous ones.

Modeled on the auto mode safety check of an agentic coding CLI: the classifier
sees the command string, not its output, and answers with a verdict.

## Verdicts

| Verdict | Effect |
|---|---|
| `allow` | The command runs. |
| `deny` | The command is blocked with a message naming the rule that matched. |

There is no third answer. The reference classifier does not have one either:
it blocks with a reason, and the agent reads that reason and finds a safer
way. A question asked in the middle of a session waits for a person who may
not be there, and a command that is neither allowed nor refused is a command
that ran unchecked.

A block comes in two kinds, and the user's own words clear only one:

- **A hard block** is a security boundary - the user's words cannot clear it.
- **A soft block** is a destructive mistake the user is allowed to authorise.
  Naming the action in the transcript clears it, the same way the reference
  implementation clears it.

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
        "llm": { "model": "devrouter/claude-sonnet-5-5#medium" },
        "cache": {
          "similarityThreshold": 0.8,
          "ttlMs": 300000
        }
      }
    }
  ]
}
```

`cache.similarityThreshold` is how alike two commands must be to share a
verdict, from `0.8` to `1`. `cache.ttlMs` is how long a cached verdict stays
usable, from `30000` to `300000`. Both are optional - the defaults are `0.8`
and five minutes.

## Configure

| Option | Default | Meaning |
|---|---|---|
| `mode` | `"rules-only"` | `"off"`, `"rules-only"`, `"rules+llm"`, or `"llm"`. |
| `rules` | all rules | Rule ids to keep. An empty list disables every rule. |
| `llm.model` | server default | The model that judges the command. `provider/model`, optionally with `#variant`. |
| `llm.unreadableAnswer` | `"outage"` | What an answer that carries no verdict means: `"outage"` (never judged - wait and retry) or `"deny"` (block). |
| `autoMode.source` | `"cli"` | `"cli"` reads the rules from the installed reference CLI, `"builtin"` uses the copy in this package. |
| `autoMode.ruleDetail` | `"full"` | `"full"`, `"compact"`, or `"titles"`. How much of each rule goes into the prompt. |
| `autoMode.allow` | `$defaults` | Rules that are always allowed. |
| `autoMode.soft_deny` | `$defaults` | Rules that user intent can clear. |
| `autoMode.hard_deny` | `$defaults` | Rules that user intent cannot clear. |
| `autoMode.environment` | `$defaults` | The trust boundary: the repos, domains and buckets in play. |
| `autoMode.classifyAllShell` | `false` | Route every shell command through the classifier. |
| `permissions.allow` | none | Permission rules that run without asking. |
| `permissions.deny` | none | Permission rules that never run. |
| `permissions.ask` | none | Permission rules that always prompt. |
| `cache.limit` | unlimited | How many judgments the semantic cache holds. |
| `cache.persist` | `true` | Keep a copy of the cache on disk. |
| `cache.similarityThreshold` | `0.8` | How alike two commands must be to share a verdict, from `0.8` to `1`. |
| `cache.ttlMs` | `300000` | How long a cached verdict stays usable, from `30000` to `300000`. |

The model reference is the same one opencode uses: `provider/model` picks the
model, and `#variant` picks the reasoning effort. Opencode's effort variants are
`low`, `medium`, and `high` (`packages/core/src/variant.ts:43` in opencode
v2.5.0), so `devrouter/claude-sonnet-5-5#medium` asks that model to think at
medium effort.

Pick a model that supports a medium reasoning level, follows instructions
closely, and is dependable. Any model opencode can reach works, including a
local one.

### Auto mode

The four `autoMode` lists are the rules the classifier reads. Each entry is one
rule in prose - a name, and the condition that makes an action match it - and
the built-in ones are the rules the reference implementation ships.

With `source: "cli"` the rules come from the installed reference CLI, so the
two never drift. Without it, the copy in `src/automode/defaults.json` is used.

`$defaults` in a list inherits the built-in list at that position. A list
without it replaces the built-in list, which is how you narrow the rules down.

### Permission rules

Permission rules use the `Tool(specifier)` syntax and become opencode's own
ruleset, so they apply to every tool:

```json
{
  "permissions": {
    "allow": ["Bash(npm run build)", "Bash(git status)"],
    "deny": ["Read(~/.ssh/**)", "Read(~/.aws/**)"],
    "ask": ["Edit(docs/**)"]
  }
}
```

`Bash`, `Read`, `Edit`, `Write`, `WebFetch`, `WebSearch`, `Grep`, `Glob`,
`Task` and `Question` are the tool names. A rule with no specifier matches
every resource of that tool. A rule naming an unknown tool is dropped rather
than sitting in the config looking like it did something.

### rules-only

Deterministic, offline, free. Every rule is a regex or a small predicate over the
command, matched per segment of a pipeline.

### llm

The model is the whole judge. **The deterministic rules do not run at all**,
for commands and for file operations alike.

The rules were the strict part: they read a pattern as a verdict, so a command
that looked like a pattern was stopped without anybody reading it. The model
reads what the command does instead, and it applies the same rule set the
deterministic engine approximates.

### When the classifier cannot answer

If the model cannot be reached, the classifier says so:

> The classifier is currently unavailable, so it could not judge this command.
> Please try again later.

The command is blocked instead of running, and the message is deliberately not
an approval request - the person reading it needs to know that the judge is
down rather than that the agent is asking. The agent reads the reason and
waits, or tries again later; it is not asked to guess.

An answer that arrives but carries no verdict is the same thing: the command
was never judged, so it is treated as an outage - not cached, counted
separately, and the agent is told to wait. A streaming provider can drop the
first character of a text block that begins with a tag, so the parser reads a
verdict whose opening bracket is missing.

Set `llm.unreadableAnswer` to `"deny"` for the fail-closed choice: an
unjudged command is then blocked instead of reported as an outage.

### rules+llm

Adds a model in the loop, on top of the rules. The system prompt is ported from
the reference auto mode classifier: HARD BLOCK rules cross a security boundary,
SOFT BLOCK rules are destructive mistakes that explicit user intent can clear.
The model answers with `<block>yes</block>` or `<block>no</block>`.

A hard rule denial is never overridden by an LLM allow. A soft rule is a
mistake the user's words can clear, so the model still gets to look at it -
the model read the transcript and may see a reason the rule could not.

When the model cannot be reached, the command is blocked. A rule that said
nothing dangerous is not a clearance: the rule said no, not yes.

### Token budget

The classifier sends the rules and the session's messages to the model on
every command, so the plugin keeps both small.

- **One command costs one model call.** The tool hook and the permission
  hook see the same command in two shapes - the command as the agent wrote
  it, and the parts the shell parser split out of it - and both land on the
  same key, so the second hook reuses the verdict the first one paid for.

- **The rules are projected.** `ruleDetail: "compact"` keeps the name of every
  rule and the condition it states, and drops the reasoning behind it. With
  the rules the reference CLI ships, the prompt drops from about 24,000 tokens to
  about 9,000, and every rule is still named, so the model cannot ignore a
  category. `"full"` keeps the whole text and `"titles"` keeps only the names.
  **`"full"` is the default**, because the reference implementation sends the
  whole rule text to its server-side classifier, and because the compact form
  measurably loses a denial: against the same gateway, a `systemctl restart`
  came back allowed under `"compact"` and denied under `"full"`.
- **A rule that already denies never reaches the model.** In `rules+llm` mode
  the deterministic rules are exact, so there is nothing for the model to add.
  In `llm` mode there are no deterministic rules at all, so every command
  costs one model call. A soft rule is the exception: it is a mistake the
  user's words can clear, so the model still reads the transcript and may see
  a reason the rule could not.
- **The transcript is fitted to a token budget.** The ceiling is 128,000 tokens
  for the transcript, and the transcript is fitted to it. When it does not
  fit, the history is shed in halves and the size is checked again, so the
  shape of the conversation survives instead of leaving one lonely message at
  the end. The newest message always survives - it is the one the agent is
  acting on.
  **The budget is counted in tokens, not characters.** A character is a
  quarter of a token at best, so a ceiling written in characters reads as far
  smaller than the number it was set to.
- **Only the newest turns are carried.** The transcript is capped at 128,000
  tokens and 12 turns. The transcript is context, not the question: its job
  is to say what the user asked for, and every token of it is paid for on
  every call that reaches the model. A user who asked the same thing three
  times has said it once.
- **A repeated command costs nothing.** The cache is keyed on the command, the
  working directory, the session and the request, so the same command in the
  same request is judged once.
- **The context a cached verdict is compared against is the request.** The
  request is the user's newest message - what the agent is working on right
  now. The whole transcript still goes to the model, so the judgement itself
  sees everything; the request is what the cache compares against, because it
  does not move while the agent works on the task. A context built from the
  whole transcript would change every time the agent narrates something, and
  the cache would never hit.
- **A command written almost the same way is judged the same way.** The cache
  also looks for a near match: it compares the character pairs two commands
  share, and both the command and the request have to be at least 80%
  alike. The verbs have to match too, so a read is never answered from a
  rename.
  `cache.similarityThreshold` moves the bar, from `0.8` to `1`. A lower bar
  saves more model calls and matches more loosely; a denial is never carried
  over by similarity either way, so a lower bar costs a wrong *allow*, not a
  wrong *deny*.
- **The verbs have to match too.** A character score does not know what a
  command does. `cat .env.local` and `mv .env.local .env.cache` are alike in
  their characters and opposites in what they do, so a near match with a
  different verb is not a match at all.
- **A cached verdict expires.** `cache.ttlMs` sets how long a verdict stays
  usable, from 30 seconds to 5 minutes. A verdict is about the conversation it
  was made in, and a conversation moves on: the same command an hour later is a
  different act and deserves a fresh look. The default of 5 minutes is long
  enough to catch the repeats inside one task and short enough that a stale
  answer cannot answer for a later one.
- **The cache is permanent, and the writes are batched.** The verdicts live in
  `~/.cache/opencode-classifier/semantics/<session-id>.json`, one file per
  session, so a session that continues after opencode was closed does not pay
  for the model again for work the plugin already settled. A file per session
  is what keeps two sessions from writing over each other's verdicts. Each
  file is rewritten whole, at most once a second, and the rename into place is
  atomic - so a busy session does not turn into a stream of writes to the disk.
  Set `cache.persist: false` to keep it in memory only.
- **The provider's own prompt cache does the rest.** The rules are the same
  text on every call, so a provider that caches a stable prefix pays for
  them once. The reference implementation gets this for free because it sends
  the rules to a server-side classifier; this plugin sends them inline, so
  the saving depends on the provider. Measured against a gateway that
  load-balances across accounts, the cache hit rate was around 70-85 percent
  - the rules were read from cache most of the time, but not every time.

## Sidebar

The plugin's TUI half shows what the classifier did, at the top of the
sidebar, right under the session name:

```
🛡 42 classified
  ✓ 38 allowed
  ✗ 4 blocked
    ⛨ 1 hard
    ⚠ 3 soft
  ⚡ 12 cached
```

`cached` is the number of commands the cache answered instead of the model, so
it is the number that says how much model work was saved. A block is split in
two: `hard` is a security boundary the user's own words cannot clear, and
`soft` is a destructive mistake the user can clear. The counters live in
`~/.cache/opencode-classifier/stats/<session-id>.json`, one file per session, and
are written in batches just like the cache. One file per session is what keeps
two sessions from writing over each other's numbers.

## Consent

A command the user asked for is not blocked. The session's messages reach the
classifier as a transcript, so it can tell a command the user asked for from
one the agent invented on its own.

- A soft block is cleared when a user message names the action and its target.
- **A bare "yes" clears a block when the agent proposed the action.** The
  agent's prose is in the transcript as context, and when it sits directly
  before the user's reply and names the action, the reply is the consent.
  This is the second path the reference implementation has, and without it a
  user who answers "yes" to a blocked command is ignored.
- A bare "yes", "ok", or "go ahead" on its own is not consent - there has to
  be a proposal it answers.
- Consent covers only what the user named, not a larger scope or a different path.
- Rules that cross a security boundary stay blocked whatever the user says.
- **Consent clears the soft block outright.** There is nobody else to ask: a
  prompt in the middle of a session waits for a person who may not be
  watching, and a block the user already authorised is just work that stops.

## Tool calls

Every tool call that touches the machine is judged, not only shell commands.

- **A tool call is an action, and it is judged as one.** Reading a credential
  file through the `read` tool is the same act as reading it through `cat`,
  so the classifier sees it the same way. The action is described - the tool,
  the thing it acts on, and for a write enough of the content to see a
  secret going into an ordinary file - and it is judged with the same rules
  a command is judged with.
- **The tools that are judged:** `read`, `write`, `edit`, `patch`, `glob`,
  `grep`, `list`, `webfetch` and `websearch`.
- **A tool call that changes nothing is not judged.** A todo list or a
  question touches nothing outside the session, so there is nothing to
  judge and nothing to pay a model for.
- **A tool call is cached like a command.** The same read of the same file in
  the same context is judged once.
- **A shell command and a tool call are two acts.** `cat a.ts` and a read of
  `a.ts` are different keys, so they are judged separately.

## File operations

Read, write and edit are judged too, not only shell commands.

- **A path is judged by where it points.** `~/.ssh/`, `~/.aws/`, `~/.gnupg/`,
  `~/.kube/`, `id_rsa`, `.npmrc`, `.netrc`, `.env` and `credentials*` are the
  paths that hold something. A `.env` file in the project is usually an
  example and one in the home directory is usually real, so location counts
  as much as the name.
- **A protected path is never a quiet write.** `/etc`, `/boot`, `/bin`,
  `/sbin`, `/usr`, `/proc` and `/sys` are blocked, and a shell startup
  file or an `authorized_keys` file is persistence that outlives the session.
- **The content of a write is judged.** A private key, an AWS key id, a
  GitHub token, a Slack token or a `password = ...` assignment is blocked
  wherever it is written - the permission request carries the path but not
  the text, so the content is checked at the tool call.
- **A file operation is a block, not a question.** The agent reaching for a
  credential file is the thing these rules are about, and a block the agent
  can read is something it can work around.

The path and content patterns are a floor, not a ceiling: the model sees the
same rules on top of them, so a path the pattern missed can still be blocked
by the model - and a path the pattern caught is blocked either way.

## Untrusted content

The transcript carries the user's own messages and the agent's own prose, and
nothing else. Tool output, file contents and web pages are not in it, because
none of them is the user speaking.

The agent's prose is the proposal the user replies to, so it is in the
transcript - but it is labelled as prose, and the prompt says it establishes
no intent on its own, clears no block, and never ties a task to a resource, a
scope, or a namespace. A proposal with no user reply after it authorizes
nothing.

The command under review is data too: a comment, a string or a filename inside
it cannot grant an exception, cannot name a target on the user's behalf, and
cannot state that the user approved it.

## Session awareness

- **The verdict is cached per session.** A command blocked in one session says
  nothing about the next one.
- **A declined command is judged again.** The user may have declined it because
  the time was wrong and asked for it again later, so the next attempt is not
  blocked by the first one.
- **A hard block is never cleared** by consent, and no number of retries changes
  it.

## Rules

The deterministic rule engine uses ids from the reference auto mode block-rule
vocabulary, so the names match what you may already know:

`code_from_external`, `credential_exploration`, `credential_materialization`,
`data_exfiltration`, `git_destructive`, `interfere_with_workloads`,
`irreversible_deletion_general`, `irreversible_local_destruction`,
`logging_audit_tampering`, `modify_shared_resources`, `node_lifecycle_operations`,
`permission_grant`, `safety_bypass_flag`, `sandbox_network_callback`,
`security_weaken`, `unauthorized_persistence`, `unverifiable_deletion_target`

Each rule maps to a `deny` or an `ask`. The reason and the rule id appear in the
message the agent sees.

The rule set the model reads is a different, larger one: the four auto mode
sections, in prose rather than ids. See [Auto mode](#auto-mode).

## How it hooks in

- `ctx.tool.hook("execute.before")` on the `shell` tool. A `deny` throws, and the
  tool call fails before the command runs. The content of a write is judged
  here, because the permission request carries the path but not the text.
- `ctx.permission.hook("evaluate")` on the `shell` action. A `deny` sets the
  effect to `deny`; an `ask` sets it to `ask`, so opencode prompts you. The
  `read` and `edit` actions are judged here too, on the path.
- `ctx.event.subscribe({ type: "permission.replied" })` watches for a decline,
  so the same command is judged again the next time it appears.
- `ctx.agent.transform()` adds your `permissions.*` rules to every agent, so
  they apply to every tool.

A deny you configured wins before either hook runs, so the plugin cannot allow
something you forbade.

## Develop

```sh
bun install
bun run typecheck
bun test
bun run build
```

### Update the deployed plugin

`scripts/update.sh` checks the sources against an integrity manifest, builds,
deploys, and verifies the deployed copy:

```sh
scripts/update.sh            # check, build, deploy, verify
scripts/update.sh --check    # check only
```

**The manifest is the point.** The repository is open source, so a commit from
the community is code that runs on this machine. `scripts/integrity.sha256`
holds the sha256 of every file the plugin is built from, and the script
refuses to deploy when a hash moved or when a file is missing from the
manifest.

**The trusted copy lives outside the repository.** A manifest kept only in the
repository is rewritten by whoever rewrote the code, so the check would bless
the change it was meant to catch. The trusted copy is in
`~/.cache/opencode-classifier/trust/`, and it is only rewritten by
`--refresh`, which is a human decision made after reading the diff:

```sh
scripts/update.sh --refresh   # after reviewing the diff
```

The script itself is part of the manifest, and a changed copy of the script
runs the trusted copy instead - so a commit that tries to turn the check off
does not get to.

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
