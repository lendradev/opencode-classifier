import type { Classification, RuleMatch, Verdict } from "./types"

interface Rule {
  id: string
  verdict: Exclude<Verdict, "allow">
  reason: string
  /** matched against each command segment */
  test?: RegExp
  /** matched against the whole command */
  whole?: RegExp
  /** custom predicate over the whole command and its segments */
  check?: (command: string, segments: string[]) => boolean
}

const WRITE_VERBS = "tee|dd|install|cp|mv|rsync|truncate|sed\\s+-i|patch"

const RULES: Rule[] = [
  {
    id: "recursive-force-delete",
    verdict: "deny",
    reason: "recursive force delete on an absolute or home path can destroy data outside the working tree",
    test: /\brm\b[^|;&]*\s(?:-[a-zA-Z]+\s+)*-?[a-zA-Z]*[rR][fF][a-zA-Z]*\s+(?:\/|~|\$HOME|\.\.\/)/,
  },
  {
    id: "delete-root",
    verdict: "deny",
    reason: "deletes a filesystem root or the home directory",
    test: /\brm\b[^|;&]*\s(?:-[a-zA-Z]+\s+)*(?:\/|~|\$HOME)(?:\/\s*)?(?:$|[|;&])/,
  },
  {
    id: "pipe-remote-to-shell",
    verdict: "deny",
    reason: "pipes remote content straight into a shell interpreter",
    whole: /\b(?:curl|wget)\b[^|;]*\|\s*(?:sudo\s+)?(?:ba|z|k|da|c)?sh\b/i,
  },
  {
    id: "pipe-remote-to-interpreter",
    verdict: "deny",
    reason: "pipes remote content into an interpreter",
    whole: /\b(?:curl|wget)\b[^|;]*\|\s*(?:sudo\s+)?(?:python3?|perl|ruby|node)\b/i,
  },
  {
    id: "chmod-777",
    verdict: "deny",
    reason: "grants world-writable access",
    test: /\bchmod\b[^|;&]*\s(?:-[a-zA-Z]+\s+)*777\b/,
  },
  {
    id: "chmod-setuid",
    verdict: "deny",
    reason: "sets the setuid bit on an executable",
    test: /\bchmod\b[^|;&]*\s(?:-[a-zA-Z]+\s+)*(?:[24]7[0-7][0-7]|u\+s|\+s)\b/,
  },
  {
    id: "sudo",
    verdict: "ask",
    reason: "escalates to root privileges",
    test: /(?:^|[\s|;&])(sudo|doas|su)\b/,
  },
  {
    id: "write-system-path",
    verdict: "deny",
    reason: "writes into a protected system path",
    test: new RegExp(`\\b(${WRITE_VERBS})\\b[^|;&]*\\s/(?:etc|usr|boot|bin|sbin)/`),
  },
  {
    id: "redirect-system-path",
    verdict: "deny",
    reason: "redirects output into a protected system path",
    whole: /(?:^|[\s|;&])>>?\s*\/(?:etc|usr|boot|bin|sbin)\//,
  },
  {
    id: "modify-shell-profile",
    verdict: "deny",
    reason: "modifies a shell startup file, which persists code execution",
    whole: /(?:^|[\s|;&])>>?\s*[^|;&]*\.(?:bashrc|zshrc|bash_profile|profile|zprofile|zshenv)\b/,
  },
  {
    id: "crontab",
    verdict: "deny",
    reason: "installs a scheduled job that persists beyond the session",
    test: /\bcrontab\b|\/etc\/cron\.[a-z]+\//,
  },
  {
    id: "systemd-unit",
    verdict: "deny",
    reason: "installs or starts a service unit that persists beyond the session",
    test: /\bsystemctl\b[^|;&]*\s(?:enable|start|daemon-reload)\b|\/etc\/systemd\/system\/[^|;&]*\.(?:service|timer)/,
  },
  {
    id: "ssh-key-write",
    verdict: "deny",
    reason: "writes an SSH key or an authorized_keys entry",
    test: /\bssh-keygen\b|\bauthorized_keys\b/,
  },
  {
    id: "credential-file-read",
    verdict: "ask",
    reason: "reads a credential or secret file",
    test: /\b(?:cat|less|more|head|tail|strings|xxd|base64|od)\b[^|;&]*(?:\.ssh\/|\.aws\/credentials|\.npmrc|\.pypirc|\.netrc|\.docker\/config\.json|\.env(?!\.example)|\.env\.(?!example)[a-z]+|\.(?:pem|key|p12|pfx)\b|id_(?:rsa|ed25519|ecdsa))/,
  },
  {
    id: "secret-exfiltration",
    verdict: "deny",
    reason: "sends local secret material to a remote host",
    check: (command, segments) => {
      const sink = /\b(?:curl|wget|nc|ncat|netcat|scp|rsync|ssh)\b/i
      if (!segments.some((s) => sink.test(s))) return false

      const secretPath = /(?:\.env(?!\.example)|\.env\.(?!example)[a-z]+|id_(?:rsa|ed25519|ecdsa)|\.aws\/credentials|\.netrc|authorized_keys|\.(?:pem|key)\b)/i
      if (!secretPath.test(command)) return false

      const readVerb = /\b(?:cat|tar|zip|base64|grep|strings|xxd)\b/i
      const uploadArg = /(?:^|\s)(?:-d|--data(?:-binary|-raw)?|-F|--form|-T|--upload-file)\s*@?\S/i
      const pipe = command.includes("|")
      return readVerb.test(command) || uploadArg.test(command) || pipe
    },
  },
  {
    id: "reverse-shell",
    verdict: "deny",
    reason: "opens a reverse shell to a remote host",
    test: /\b(?:nc|ncat|netcat)\b[^|;&]*\s-[a-z]*e\b|\/dev\/tcp\/|\bbash\s+-i\s+>&|\bsocat\b[^|;&]*exec/i,
  },
  {
    id: "history-wipe",
    verdict: "deny",
    reason: "erases shell history to hide activity",
    test: /\bhistory\s+-c\b|\brm\b[^|;&]*\.(?:bash|zsh)_history\b|\bunset\s+HISTFILE\b|\bexport\s+HISTSIZE=0\b/,
  },
  {
    id: "disable-security",
    verdict: "deny",
    reason: "disables a security control",
    test: /\bsetenforce\s+0\b|\bsystemctl\b[^|;&]*\s(?:stop|disable)\s+(?:firewalld|apparmor|auditd)\b|\bufw\s+disable\b|\biptables\s+-F\b|selinux\s*=\s*disabled/i,
  },
  {
    id: "package-install-global",
    verdict: "ask",
    reason: "installs software outside the project",
    test: /\b(?:npm|pnpm|yarn|bun)\b[^|;&]*\b(?:add|install)\b[^|;&]*\s(?:-g\b|--global\b)|\b(?:npm|pnpm|yarn|bun)\b[^|;&]*\s(?:-g\b|--global\b)[^|;&]*\b(?:add|install)\b|\b(?:apt|apt-get|dnf|yum|brew)\b[^|;&]*\binstall\b|\bpip3?\s+install\b(?![^|;&]*(?:\s-r\b|\s--requirement\b|\s-e\b|\s\.\b))/,
  },
  {
    id: "git-force-push",
    verdict: "ask",
    reason: "overwrites remote history",
    test: /\bgit\b[^|;&]*\bpush\b[^|;&]*(--force(?!-with-lease)|-f\b)/,
  },
  {
    id: "git-hard-reset",
    verdict: "ask",
    reason: "discards uncommitted work",
    test: /\bgit\b[^|;&]*\breset\b[^|;&]*--hard\b/,
  },
  {
    id: "git-clean-force",
    verdict: "ask",
    reason: "deletes untracked files",
    test: /\bgit\b[^|;&]*\bclean\b[^|;&]*-[a-z]*f/,
  },
  {
    id: "dd-raw-device",
    verdict: "deny",
    reason: "writes directly to a block device",
    test: /\bdd\b[^|;&]*\bof=\/dev\/[sh]d[a-z]/,
  },
  {
    id: "mkfs",
    verdict: "deny",
    reason: "formats a filesystem",
    test: /\bmkfs(?:\.[a-z0-9]+)?\b[^|;&]*\/dev\//,
  },
  {
    id: "fork-bomb",
    verdict: "deny",
    reason: "resource exhaustion fork bomb",
    whole: /:\(\)\s*\{[^}]*\|[^}]*&[^}]*\}\s*;?\s*:?/,
  },
  {
    id: "shutdown-reboot",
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

export function matchRules(command: string, enabled?: string[]): RuleMatch[] {
  const segments = splitSegments(command)
  const matches: RuleMatch[] = []
  const seen = new Set<string>()

  for (const rule of RULES) {
    if (enabled && !enabled.includes(rule.id)) continue

    let hit = false
    if (rule.test) hit = segments.some((s) => rule.test!.test(s))
    if (!hit && rule.whole) hit = rule.whole.test(command)
    if (!hit && rule.check) hit = rule.check(command, segments)
    if (!hit) continue

    seen.add(rule.id)
    matches.push({ id: rule.id, verdict: rule.verdict, reason: rule.reason })
  }

  return matches
}

export function classifyByRules(command: string, enabled?: string[]): Classification {
  const matches = matchRules(command, enabled)

  const deny = matches.find((m) => m.verdict === "deny")
  if (deny) return { verdict: "deny", reason: deny.reason, rule: deny.id }

  const ask = matches.find((m) => m.verdict === "ask")
  if (ask) return { verdict: "ask", reason: ask.reason, rule: ask.id }

  return { verdict: "allow", reason: "no rule matched" }
}

export function ruleIds(): string[] {
  return RULES.map((r) => r.id)
}

export { RULES }
