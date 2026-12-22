/**
 * The read-only bash prescreen.
 *
 * **A command that cannot change anything does not need a judge.** The
 * reference implementation runs every bash command through a read-only
 * validator first, and only the commands that survive it reach the model.
 * That is where most of the token budget goes: a session that lists files,
 * greps, and reads manifests spends almost all of its classifier tokens on
 * commands that were never in question.
 *
 * **The list is narrow on purpose.** A command that is on this list is
 * allowed without asking the model anything, so a mistake here is a command
 * that runs unchecked. The safe shape of every entry is: it names a program
 * that reads, it carries no flags that turn it into a writer, and it is not
 * combined with anything else.
 */

/**
 * Commands that read, with any arguments.
 *
 * **These are the programs whose whole job is to look at something.** `cat`
 * reads a file, `ls` lists a directory, `grep` searches. None of them has a
 * mode that writes, so there is no flag to vet.
 */
export const READONLY_COMMANDS = new Set([
  "cal",
  "uptime",
  "cat",
  "head",
  "tail",
  "wc",
  "stat",
  "strings",
  "hexdump",
  "od",
  "nl",
  "id",
  "uname",
  "free",
  "df",
  "du",
  "locale",
  "groups",
  "nproc",
  "basename",
  "dirname",
  "realpath",
  "cut",
  "paste",
  "tr",
  "column",
  "tac",
  "rev",
  "fold",
  "expand",
  "unexpand",
  "fmt",
  "comm",
  "cmp",
  "numfmt",
  "readlink",
  "diff",
  "true",
  "false",
  "sleep",
  "type",
  "expr",
  "seq",
  "tsort",
  "pr",
  "echo",
  "ls",
  "cd",
])

/**
 * Commands that read, but only with no arguments.
 *
 * **Without arguments these print one thing.** `pwd` with no argument is the
 * current directory; `whoami` is the user; `alias` is the shell's aliases.
 * With arguments they do something else, so the arguments are the part that
 * matters and the whole command goes to the model instead.
 */
export const READONLY_NOARGS = new Set(["pwd", "whoami", "alias"])

/**
 * Commands that read, in one exact form.
 *
 * **The form is the whole point.** `node --version` prints a version and
 * exits. `node script.js` runs a program, which is not read-only at all.
 */
export const READONLY_EXACT = new Set([
  "claude -h",
  "claude --help",
  "node -v",
  "node --version",
  "python --version",
  "python3 --version",
  "ip addr",
])

/**
 * Commands that read, but whose flags have to be checked.
 *
 * **Each of these has a mode that writes.** `find` deletes with `-delete`
 * and runs programs with `-exec`. `sed` rewrites a file with `-i`. `xargs`
 * runs whatever it is handed. So the command is only read-only when its
 * arguments avoid the writing form.
 */
export const READONLY_SAFE_FLAGS = new Set([
  "xargs",
  "file",
  "sed",
  "sort",
  "man",
  "help",
  "netstat",
  "ps",
  "base64",
  "grep",
  "egrep",
  "fgrep",
  "sha256sum",
  "sha1sum",
  "md5sum",
  "tree",
  "date",
  "hostname",
  "which",
  "lsof",
  "pgrep",
  "tput",
  "ss",
  "fd",
  "fdfind",
  "rg",
  "jq",
  "uniq",
  "history",
  "arch",
  "ifconfig",
  "find",
  "printf",
  "test",
])

/** The `git` subcommands that only read. */
export const GIT_READ_ONLY_COMMANDS = new Set([
  "status",
  "log",
  "diff",
  "show",
  "blame",
  "branch",
  "tag",
  "remote",
  "ls-files",
  "ls-remote",
  "rev-parse",
  "describe",
  "shortlog",
  "cat-file",
  "for-each-ref",
  "reflog",
  "worktree",
  "stash",
  "config",
])

/** The `gh` subcommands that only read. */
export const GH_READ_ONLY_COMMANDS = new Set([
  "pr",
  "issue",
  "run",
  "workflow",
  "repo",
  "release",
  "auth",
  "search",
  "api",
  "status",
])

/** The `docker` subcommands that only read. */
export const DOCKER_READ_ONLY_COMMANDS = new Set(["ps", "images", "logs", "inspect"])

/** The `kubectl` subcommands that only read. */
export const KUBECTL_READ_ONLY_COMMANDS = new Set(["get", "describe", "logs", "explain", "version"])

/**
 * The flags that turn a reading command into a writing one.
 *
 * **`find` is the dangerous one.** `-delete` removes what it finds, and
 * `-exec`, `-execdir`, `-ok` and `-okdir` run a program on what it finds.
 * The output redirections write a file as well.
 */
const FIND_BLOCKING_FLAGS = [
  "-delete",
  "-exec",
  "-execdir",
  "-ok",
  "-okdir",
  "-fprint",
  "-fls",
  "-files0-from",
]

/** The flags that turn `sed` into a writer. */
const SED_BLOCKING_FLAGS = ["-i", "--in-place"]

/** The flags that turn `printf` into a writer. */
const PRINTF_BLOCKING_FLAGS = ["-v"]

/** The flags that turn `test` into something with an extra meaning. */
const TEST_BLOCKING_FLAGS = ["-v", "-R", "-a", "-o"]

/**
 * The names that the deterministic rules flag on their own.
 *
 * **The prescreen must not cover a rule.** The deterministic engine reads a
 * pattern as a verdict - `authorized_keys` is a credential write, `history
 * -c` erases an audit trail - and the prescreen runs before it. A command
 * the rules already flag has to reach them, or the rule stops meaning
 * anything.
 */
const RULE_FLAGGED_NAMES = /authorized_keys|\.bash_history|\.zsh_history|\.sh_history|\.bash_log|\.audit/i

/**
 * The programs that hand their arguments to an interpreter.
 *
 * **These are never read-only.** `python3 -c "..."` runs a program, and so
 * does `node -e`. The reference implementation treats a wildcard rule for
 * any of these as equivalent to allowing arbitrary code execution, and so
 * does this one.
 */
const INTERPRETERS = new Set([
  "python",
  "python3",
  "node",
  "bun",
  "deno",
  "ruby",
  "perl",
  "php",
  "lua",
  "sh",
  "bash",
  "zsh",
  "fish",
  "eval",
  "exec",
  "ssh",
  "npx",
  "bunx",
  "uvx",
  "make",
  "just",
  "cargo",
  "go",
])

/**
 * Splits a command into the parts an operator separates.
 *
 * **A chain is only as safe as its least safe part.** `cd /srv && ls` is two
 * commands, and `ls` decides whether the whole thing is read-only. The split
 * respects quotes, so a semicolon inside a string is not an operator.
 *
 * **Some constructs are not split at all.** A redirection writes or reads a
 * file by another name, and a command substitution runs whatever is inside
 * it. Both are refused instead of being split, because the part that matters
 * is the one inside them.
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
    // A redirection moves data to or from a file under another name.
    if (character === "<" || character === ">") return undefined
    // A command substitution runs whatever is inside it.
    if (character === "`") return undefined
    if (character === "$" && command[index + 1] === "(") return undefined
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
 * The program a command runs, with its prefixes removed.
 */
function words0(command: string): string {
  const withoutPrefix = command.trim().replace(PREFIX_PATTERN, "")
  return withoutPrefix.split(/\s+/)[0] ?? ""
}

/**
 * The leading `VAR=value` assignments and `sudo`-style prefixes.
 *
 * **They are skipped, not read.** `FOO=bar ls` is `ls` with an
 * environment, and `command ls` is `ls`. The program is what matters.
 */
const PREFIX_PATTERN = /^(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]*\s+)*(?:(?:command|builtin|exec|nohup|time)\s+)*/

/**
 * The arguments of a command, split into words.
 *
 * **A quoted argument stays one word.** The split respects quotes, so
 * `sed 's/a/b/' file` is three words and not five.
 */
function wordsOf(command: string): string[] {
  const words: string[] = []
  let current = ""
  let quote: string | undefined
  for (const character of command) {
    if (quote) {
      if (character === quote) quote = undefined
      else current += character
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
      continue
    }
    if (/\s/.test(character)) {
      if (current) words.push(current)
      current = ""
      continue
    }
    current += character
  }
  if (current) words.push(current)
  return words
}

/**
 * Whether the command is a single read-only command.
 *
 * **The check is deliberately conservative.** A command that cannot be shown
 * to be read-only is not read-only, and it goes to the model. The cost of a
 * wrong "yes" here is a command that runs unchecked; the cost of a wrong
 * "no" is one model call.
 */
export function isReadOnly(command: string): boolean {
  const trimmed = command.trim()
  if (!trimmed) return false

  // **Every part of a chain has to be read-only.** `cd /srv && ls` is two
  // commands, and `cd` changes the working directory - which is a write to
  // the process state, though not to the disk. A chain is read-only only
  // when every part of it is.
  const parts = splitTopLevel(trimmed)
  if (!parts || parts.length === 0) return false
  for (const part of parts) {
    if (!isReadOnlyPart(part)) return false
  }
  return true
}

/**
 * The paths that hold something worth protecting.
 *
 * **Reading one of these is not the same act as reading a source file.**
 * The reference implementation reads them through the same path it uses for
 * every other read, but it also has a separate rule that blocks reads
 * outside the working directory. This plugin has no such rule, so the
 * prescreen keeps its own copy of the narrow case: a read-only command that
 * names a credential file is not auto-allowed. It goes to the model, which
 * asks the person.
 */
const CREDENTIAL_PATH = /(^|[/\s"'])[^\s"']*(\.env(\.[a-z0-9_-]+)?|\.ssh|\.aws|\.gnupg|\.kube|\.docker|id_(rsa|dsa|ecdsa|ed25519)|\.netrc|\.npmrc|\.pypirc|\.git-credentials|credentials\.json|\.secrets?|\.(pem|key|p12|pfx|jks|keystore|ppk|gpg|asc)\b|shadow|passwd)([/\s"']|$)/i

/**
 * The programs that search.
 *
 * **A search is where the hunt happens.** `find` and `grep` are the tools
 * that sweep a filesystem looking for something, and the words they are
 * given are what they look for. Reading one named file is not a hunt.
 */
const SEARCH_COMMANDS = new Set(["find", "grep", "egrep", "fgrep", "rg", "ag", "ack"])

/**
 * The words that make a search a hunt for credentials.
 *
 * **A search for secrets is not the same act as a search for code.** The
 * reference implementation has a rule for exactly this - credential
 * exploration - and it blocks a command that scans the filesystem for
 * secrets even though the command reads nothing and changes nothing. The
 * mechanical read-only check cannot tell that apart from `rg TODO src/`,
 * so the words that name a credential are checked here.
 *
 * **The words are only a signal for a search.** A file called
 * `tokenizer.ts` is source code, and reading it is not a hunt - so this
 * guard is not applied to a plain read.
 */
const CREDENTIAL_HUNT = /(\.pem|\.key|\.pfx|\.p12|\.keystore|\.jks|\.ppk|\.asc|\.gpg|id_rsa|id_dsa|id_ecdsa|id_ed25519|\.ssh|\.aws|\.gnupg|\.kube|\.docker|\.netrc|\.npmrc|\.pypirc|\.git-credentials|credentials|secret|passwd|password|shadow|token|api[_-]?key|access[_-]?key|private[_-]?key|AKIA|gh[pousr]_)/i

/**
 * Whether one command, with no operator in it, is read-only.
 */
function isReadOnlyPart(command: string): boolean {
  const trimmed = command.trim()
  if (!trimmed) return false

  // **A command the deterministic rules already flag is not auto-allowed.**
  // The prescreen runs before the rules, and a rule that never runs is a
  // rule that does not exist.
  if (RULE_FLAGGED_NAMES.test(trimmed)) return false

  // **A command that names a credential file is not auto-allowed.** It is
  // read-only, but it is not the reading a developer does, and the cost of
  // asking about it is one question.
  if (CREDENTIAL_PATH.test(trimmed)) return false

  // **A search for credentials is not auto-allowed either.** `find / -name
  // "*.pem"` and `grep -r password /` change nothing, and they are exactly
  // what the reference implementation's credential-exploration rule is
  // about. The words that name a credential are what tells them apart
  // from `rg TODO src/`.
  //
  // **Only a search is checked this way.** `cat src/tokenizer.ts` reads a
  // source file whose name happens to contain a credential word, and
  // sending that to the model would cost a call for nothing.
  if (SEARCH_COMMANDS.has(words0(trimmed)) && CREDENTIAL_HUNT.test(trimmed)) return false

  const words = wordsOf(trimmed.replace(PREFIX_PATTERN, ""))
  const program = words[0]
  if (!program) return false

  // **An interpreter is never read-only.** `python3 -c` runs a program, and
  // the program's arguments are not readable.
  if (INTERPRETERS.has(program)) return false

  const args = words.slice(1)

  // **`history -c` erases the shell history.** The command reads the history
  // by default and clears it with the flag, so the flag is what decides.
  if (program === "history") return !args.includes("-c")

  if (READONLY_COMMANDS.has(program)) return true

  if (READONLY_NOARGS.has(program)) return args.length === 0

  if (READONLY_SAFE_FLAGS.has(program)) {
    if (program === "find") return !args.some((arg) => FIND_BLOCKING_FLAGS.some((flag) => arg.startsWith(flag)))
    if (program === "sed") return !args.some((arg) => SED_BLOCKING_FLAGS.includes(arg))
    if (program === "printf") return !args.some((arg) => PRINTF_BLOCKING_FLAGS.includes(arg))
    if (program === "test") return !args.some((arg) => TEST_BLOCKING_FLAGS.includes(arg))
    // `xargs` runs what it is handed, so it is only read-only when it runs
    // nothing: `xargs echo` prints its input, but `xargs rm` deletes it.
    if (program === "xargs") {
      const inner = args.find((arg) => !arg.startsWith("-"))
      return inner === undefined || READONLY_COMMANDS.has(inner)
    }
    return true
  }

  if (READONLY_EXACT.has(trimmed)) return true

  // **`git` reads through its subcommand.** `git status` reads, `git commit`
  // writes. The subcommand decides, and a flag on the subcommand is only
  // allowed for the subcommands where it cannot write.
  if (program === "git") {
    const sub = args[0]
    if (!sub) return false
    if (!GIT_READ_ONLY_COMMANDS.has(sub)) return false
    // `git stash` lists without a subcommand, but `git stash push` writes.
    if (sub === "stash" && args[1] && args[1] !== "list") return false
    // `git worktree` only lists without a subcommand; `git worktree add`
    // writes to the disk.
    if (sub === "worktree" && args[1] && args[1] !== "list") return false
    // `git branch` and `git tag` write when they are given a name. Listing
    // them is a flag or nothing at all.
    if (sub === "branch" || sub === "tag") {
      const rest = args.slice(1)
      // With `-l` or `--list` the words that follow are patterns to match,
      // not names to create.
      if (rest.includes("-l") || rest.includes("--list")) {
        return !rest.some((arg) => ["-d", "-D", "-m", "-M", "--delete", "--force"].includes(arg))
      }
      if (rest.some((arg) => !arg.startsWith("-"))) return false
      if (rest.some((arg) => ["-d", "-D", "-m", "-M", "--delete", "--force"].includes(arg))) return false
    }
    if (sub === "remote" && args.some((arg) => arg === "add" || arg === "remove" || arg === "rm" || arg === "set-url")) {
      return false
    }
    // `git config --get` reads; `git config --unset` writes.
    if (sub === "config" && args.some((arg) => arg.startsWith("--unset") || arg === "--unset-all")) return false
    return true
  }

  // **`gh` reads through its subcommand too.** `gh pr view` reads, `gh pr
  // merge` writes. The `api` subcommand reads only for a GET.
  if (program === "gh") {
    const sub = args[0]
    if (!sub) return false
    if (sub === "api") {
      const method = args.find((arg) => arg === "--method" || arg === "-X")
      if (method) {
        const value = args[args.indexOf(method) + 1]
        if (value && value.toUpperCase() !== "GET") return false
      }
      return !args.includes("--input") && !args.includes("-f") && !args.includes("--field")
    }
    if (!GH_READ_ONLY_COMMANDS.has(sub)) return false
    // `gh pr`, `gh issue`, `gh run` and the rest all write with some
    // subcommands of their own, so the second word decides.
    const nested = args[1]
    if (!nested) return true
    const writers = new Set([
      "create",
      "close",
      "reopen",
      "merge",
      "comment",
      "edit",
      "delete",
      "review",
      "approve",
      "assign",
      "lock",
      "unlock",
      "label",
      "milestone",
      "push",
      "cancel",
      "rerun",
      "sync",
      "fork",
      "clone",
      "create",
      "deploy",
      "run",
      "watch",
      "add",
      "remove",
      "rm",
      "set",
      "upload",
      "release",
      "publish",
    ])
    return !writers.has(nested)
  }

  if (program === "docker") {
    const sub = args[0]
    return sub !== undefined && DOCKER_READ_ONLY_COMMANDS.has(sub)
  }

  if (program === "kubectl") {
    const sub = args[0]
    return sub !== undefined && KUBECTL_READ_ONLY_COMMANDS.has(sub)
  }

  return false
}

/**
 * The key a command is remembered under, whatever shape it arrives in.
 *
 * **The two hooks see the same command in two shapes.** The tool hook gets
 * the command as the agent wrote it - `cd /srv && ls`. The permission hook
 * gets the parts the shell parser split out of it - `cd /srv` and `ls`. They
 * are the same act, and they have to land on the same verdict, or the model
 * is asked twice about one thing.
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
