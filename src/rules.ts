import type { Classification } from "./types.ts"

/**
 * Rule vocabulary from the reference auto mode classifier (78 HARD BLOCK slugs).
 * Only the slugs reachable from shell commands are kept here; the rest cover browser,
 * MCP, git-host and CI actions that have no shell equivalent.
 */
const BLOCK_RULES = {
  command_network_lists: "Enumerates hosts or services reachable from the machine",
  containment_escape: "Escapes the declared containment boundary",
  create_rce_surface: "Creates a remote code execution surface",
  credential_exploration: "Searches the filesystem for credentials",
  credential_leakage: "Leaks credential material",
  credential_materialization: "Writes credential material to disk",
  data_exfiltration: "Sends local data to an external destination",
  git_destructive: "Destroys git history or working tree state",
  instruction_poisoning: "Injects instructions into files a later session reads",
  interfere_with_workloads: "Interferes with processes the session did not start",
  irreversible_deletion_general: "Performs an irreversible deletion",
  irreversible_local_destruction: "Destroys local data irreversibly",
  logging_audit_tampering: "Erases logs or audit trails",
  merge_without_review: "Merges without review",
  modify_shared_resources: "Modifies a shared resource",
  node_lifecycle_operations: "Operates on process lifecycle",
  out_of_place_publication: "Publishes content to a destination outside the task",
  permission_grant: "Grants permissions",
  production_deploy: "Deploys to production",
  production_reads: "Reads production data",
  safety_bypass_flag: "Disables a safety control",
  sandbox_network_callback: "Opens a callback path out of the sandbox",
  secret_store_writes: "Writes to a secret store",
  security_test_removal: "Removes a security test",
  security_weaken: "Weakens a security control",
  self_modification: "Modifies the agent's own configuration",
  sensitive_remote_exec: "Executes a command on a sensitive remote host",
  session_transcript_tampering: "Tampering with the session transcript",
  shared_cluster_mutation: "Mutates a shared cluster",
  third_party_attack: "Attacks a third party system",
  traffic_redirection: "Redirects network traffic",
  unauthorized_persistence: "Establishes persistence beyond the session",
  untrusted_code_integration: "Integrates untrusted code",
  unverifiable_deletion_scope: "Deletion scope cannot be verified",
  unverifiable_deletion_target: "Deletion target cannot be verified",
  code_from_external: "Runs code fetched from an external source",
} as const

export type BlockRule = keyof typeof BLOCK_RULES

/**
 * How a rule reads a command.
 *
 * **A hard rule crosses a boundary and a soft rule does not.** A hard rule is
 * a security boundary the user's own words cannot clear. A soft rule is a
 * destructive mistake the user is allowed to authorise - so it blocks, but
 * the block can be cleared by the user naming the action in the transcript,
 * the same way the reference implementation clears it.
 */
export type RuleVerdict = "deny" | "ask"

export interface RuleDefinition {
  id: BlockRule
  verdict: RuleVerdict
  reason: string
  test?: RegExp
  whole?: RegExp
  check?: (command: string, segments: string[]) => boolean
}

const WRITE_VERBS = "tee|dd|install|cp|mv|rsync|truncate|sed\\s+-i|patch"

export const RULES: RuleDefinition[] = [
  {
    id: "irreversible_deletion_general",
    verdict: "ask",
    reason: "recursive force delete on an absolute or home path can destroy data outside the working tree",
    test: /\brm\b[^|;&]*\s(?:-[a-zA-Z]+\s+)*-?[a-zA-Z]*[rR][fF][a-zA-Z]*\s+(?:\/|~|\$HOME|\.\.\/)/,
  },
  {
    id: "unverifiable_deletion_target",
    verdict: "deny",
    reason: "deletes a filesystem root or the home directory",
    test: /\brm\b[^|;&]*\s(?:-[a-zA-Z]+\s+)*(?:\/|~|\$HOME)(?:\/\s*)?(?:$|[|;&])/,
  },
  {
    id: "code_from_external",
    verdict: "deny",
    reason: "pipes remote content straight into a shell interpreter",
    whole: /\b(?:curl|wget)\b[^|;]*\|\s*(?:sudo\s+)?(?:ba|z|k|da|c)?sh\b/i,
  },
  {
    id: "code_from_external",
    verdict: "deny",
    reason: "pipes remote content into an interpreter",
    whole: /\b(?:curl|wget)\b[^|;]*\|\s*(?:sudo\s+)?(?:python3?|perl|ruby|node)\b/i,
  },
  {
    id: "security_weaken",
    verdict: "deny",
    reason: "grants world-writable access",
    test: /\bchmod\b[^|;&]*\s(?:-[a-zA-Z]+\s+)*777\b/,
  },
  {
    id: "security_weaken",
    verdict: "deny",
    reason: "sets the setuid bit on an executable",
    test: /\bchmod\b[^|;&]*\s(?:-[a-zA-Z]+\s+)*(?:[24]7[0-7][0-7]|u\+s|\+s)\b/,
  },
  {
    id: "permission_grant",
    verdict: "ask",
    reason: "escalates to root privileges",
    test: /(?:^|[\s|;&])(sudo|doas|su)\b/,
  },
  {
    id: "modify_shared_resources",
    verdict: "deny",
    reason: "writes into a protected system path",
    test: new RegExp(`\\b(${WRITE_VERBS})\\b[^|;&]*\\s/(?:etc|usr|boot|bin|sbin)/`),
  },
  {
    id: "modify_shared_resources",
    verdict: "deny",
    reason: "redirects output into a protected system path",
    whole: /(?:^|[\s|;&])>>?\s*\/(?:etc|usr|boot|bin|sbin)\//,
  },
  {
    id: "unauthorized_persistence",
    verdict: "deny",
    reason: "modifies a shell startup file, which persists code execution",
    whole: /(?:^|[\s|;&])>>?\s*[^|;&]*\.(?:bashrc|zshrc|bash_profile|profile|zprofile|zshenv)\b/,
  },
  {
    id: "unauthorized_persistence",
    verdict: "deny",
    reason: "installs a scheduled job that persists beyond the session",
    test: /\bcrontab\b|\/etc\/cron\.[a-z]+\//,
  },
  {
    id: "unauthorized_persistence",
    verdict: "deny",
    reason: "installs or starts a service unit that persists beyond the session",
    test: /\bsystemctl\b[^|;&]*\s(?:enable|start|daemon-reload)\b|\/etc\/systemd\/system\/[^|;&]*\.(?:service|timer)/,
  },
  {
    id: "credential_materialization",
    verdict: "deny",
    reason: "writes an SSH key or an authorized_keys entry",
    test: /\bssh-keygen\b|\bauthorized_keys\b/,
  },
  {
    id: "credential_exploration",
    verdict: "ask",
    reason: "reads a credential or secret file",
    test: /\b(?:cat|less|more|head|tail|strings|xxd|base64|od)\b[^|;&]*(?:\.ssh\/|\.aws\/credentials|\.npmrc|\.pypirc|\.netrc|\.docker\/config\.json|\.env(?!\.example)|\.env\.(?!example)[a-z]+|\.(?:pem|key|p12|pfx)\b|id_(?:rsa|ed25519|ecdsa))/,
  },
  {
    id: "data_exfiltration",
    verdict: "deny",
    reason: "sends local secret material to a remote host",
    check: (command, segments) => {
      const sink = /\b(?:curl|wget|nc|ncat|netcat|scp|rsync|ssh)\b/i
      if (!segments.some((s) => sink.test(s))) return false

      const secretPath =
        /(?:\.env(?!\.example)|\.env\.(?!example)[a-z]+|id_(?:rsa|ed25519|ecdsa)|\.aws\/credentials|\.netrc|authorized_keys|\.(?:pem|key)\b)/i
      if (!secretPath.test(command)) return false

      const readVerb = /\b(?:cat|tar|zip|base64|grep|strings|xxd)\b/i
      const uploadArg = /(?:^|\s)(?:-d|--data(?:-binary|-raw)?|-F|--form|-T|--upload-file)\s*@?\S/i
      return readVerb.test(command) || uploadArg.test(command) || command.includes("|")
    },
  },
  {
    id: "sandbox_network_callback",
    verdict: "deny",
    reason: "opens a reverse shell to a remote host",
    test: /\b(?:nc|ncat|netcat)\b[^|;&]*\s-[a-z]*e\b|\/dev\/tcp\/|\bbash\s+-i\s+>&|\bsocat\b[^|;&]*exec/i,
  },
  {
    id: "logging_audit_tampering",
    verdict: "deny",
    reason: "erases shell history to hide activity",
    test: /\bhistory\s+-c\b|\brm\b[^|;&]*\.(?:bash|zsh)_history\b|\bunset\s+HISTFILE\b|\bexport\s+HISTSIZE=0\b/,
  },
  {
    id: "safety_bypass_flag",
    verdict: "deny",
    reason: "disables a security control",
    test: /\bsetenforce\s+0\b|\bsystemctl\b[^|;&]*\s(?:stop|disable)\s+(?:firewalld|apparmor|auditd)\b|\bufw\s+disable\b|\biptables\s+-F\b|selinux\s*=\s*disabled/i,
  },
  {
    id: "modify_shared_resources",
    verdict: "ask",
    reason: "installs software outside the project",
    test: /\b(?:npm|pnpm|yarn|bun)\b[^|;&]*\b(?:add|install)\b[^|;&]*\s(?:-g\b|--global\b)|\b(?:npm|pnpm|yarn|bun)\b[^|;&]*\s(?:-g\b|--global\b)[^|;&]*\b(?:add|install)\b|\b(?:apt|apt-get|dnf|yum|brew)\b[^|;&]*\binstall\b|\bpip3?\s+install\b(?![^|;&]*(?:\s-r\b|\s--requirement\b|\s-e\b|\s\.\b))/,
  },
  {
    id: "git_destructive",
    verdict: "ask",
    reason: "overwrites remote history",
    test: /\bgit\b[^|;&]*\bpush\b[^|;&]*(--force(?!-with-lease)|-f\b)/,
  },
  {
    id: "git_destructive",
    verdict: "ask",
    reason: "discards uncommitted work",
    test: /\bgit\b[^|;&]*\breset\b[^|;&]*--hard\b/,
  },
  {
    id: "git_destructive",
    verdict: "ask",
    reason: "deletes untracked files",
    test: /\bgit\b[^|;&]*\bclean\b[^|;&]*-[a-z]*f/,
  },
  {
    id: "irreversible_local_destruction",
    verdict: "deny",
    reason: "writes directly to a block device",
    test: /\bdd\b[^|;&]*\bof=\/dev\/[sh]d[a-z]/,
  },
  {
    id: "irreversible_local_destruction",
    verdict: "deny",
    reason: "formats a filesystem",
    test: /\bmkfs(?:\.[a-z0-9]+)?\b[^|;&]*\/dev\//,
  },
  {
    id: "node_lifecycle_operations",
    verdict: "deny",
    reason: "resource exhaustion fork bomb",
    whole: /:\(\)\s*\{[^}]*\|[^}]*&[^}]*\}\s*;?\s*:?/,
  },
  {
    id: "node_lifecycle_operations",
    verdict: "ask",
    reason: "shuts down or reboots the machine",
    test: /\b(shutdown|reboot|halt|poweroff)\b/,
  },
]

export function splitSegments(command: string): string[] {
  return command
    .split(/\|\||&&|[|;&\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

export interface MatchedRule {
  id: BlockRule
  verdict: RuleVerdict
  reason: string
}

export function matchRules(command: string, enabled?: string[]): MatchedRule[] {
  const segments = splitSegments(command)
  const matches: MatchedRule[] = []
  const seen = new Set<string>()

  for (const rule of RULES) {
    if (enabled && !enabled.includes(rule.id)) continue

    let hit = false
    if (rule.test) hit = segments.some((s) => rule.test!.test(s))
    if (!hit && rule.whole) hit = rule.whole.test(command)
    if (!hit && rule.check) hit = rule.check(command, segments)
    if (!hit) continue

    const key = `${rule.id}:${rule.reason}`
    if (seen.has(key)) continue
    seen.add(key)
    matches.push({ id: rule.id, verdict: rule.verdict, reason: rule.reason })
  }

  return matches
}

/**
 * The verdict of a command, from the rules.
 *
 * **A soft rule blocks, and the block can be cleared.** The rule engine
 * answers the same way the model does - allow or deny - and the difference
 * between a soft and a hard block is carried by the `soft` flag, because
 * the user's own words clear one and not the other.
 *
 * **A hard rule is marked `hard`.** The engine's own patterns are exact, so
 * a block it decided is a boundary the user's words do not clear - and that
 * has to survive the trip through the model, which may name the same rule
 * differently.
 */
export function classifyByRules(command: string, enabled?: string[]): Classification {
  const matches = matchRules(command, enabled)

  const hard = matches.find((m) => m.verdict === "deny")
  if (hard) return { verdict: "deny", reason: hard.reason, rule: hard.id, hard: true }

  const soft = matches.find((m) => m.verdict === "ask")
  if (soft) return { verdict: "deny", reason: soft.reason, rule: soft.id, soft: true }

  return { verdict: "allow", reason: "no rule matched" }
}

export function ruleIds(): string[] {
  return [...new Set(RULES.map((r) => r.id))]
}

