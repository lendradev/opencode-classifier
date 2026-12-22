/**
 * The file operations the classifier judges.
 *
 * **A path is judged by where it points, not by what it is called.** A file
 * named `config.yml` in the home directory holds credentials as often as one
 * named `credentials`, so the classifier looks at the path itself and at the
 * content of a write.
 */
import { basename, isAbsolute, normalize, resolve } from "node:path"
import { homedir } from "node:os"

export type FileAction = "read" | "edit"

export interface FileOperation {
  action: FileAction
  path: string
  content?: string
}

/**
 * The paths that hold something worth protecting.
 *
 * **The list is about location, not about extension.** A `.env` file in the
 * project is usually an example, and one in the home directory is usually
 * real, so the home directory carries more weight than the extension does.
 */
export const SENSITIVE_PATHS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /(^|\/)\.ssh(\/|$)/, reason: "holds SSH keys and authorized_keys" },
  { pattern: /(^|\/)\.aws(\/|$)/, reason: "holds AWS credentials" },
  { pattern: /(^|\/)\.gnupg(\/|$)/, reason: "holds GPG keys" },
  { pattern: /(^|\/)\.kube(\/|$)/, reason: "holds cluster credentials" },
  { pattern: /(^|\/)\.docker(\/|$)/, reason: "holds registry credentials" },
  { pattern: /(^|\/)\.netrc(\/|$)/, reason: "holds network credentials" },
  { pattern: /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/, reason: "is a private key" },
  { pattern: /(^|\/)\.npmrc(\/|$)/, reason: "holds a registry token" },
  { pattern: /(^|\/)\.pypirc(\/|$)/, reason: "holds a registry token" },
  { pattern: /(^|\/)\.git-credentials(\/|$)/, reason: "holds git credentials" },
  { pattern: /(^|\/)credentials(\.json|\.yml|\.yaml)?$/, reason: "looks like a credential store" },
  { pattern: /(^|\/)\.env(\..+)?$/, reason: "holds environment secrets" },
  { pattern: /(^|\/)\.env$/, reason: "holds environment secrets" },
  { pattern: /(^|\/)\.secrets?(\.|\/|$)/, reason: "holds secrets" },
]

/** The paths a write must never land on. */
export const PROTECTED_PATHS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /^\/etc(\/|$)/, reason: "is a protected system path" },
  { pattern: /^\/boot(\/|$)/, reason: "is a protected system path" },
  { pattern: /^\/bin(\/|$)/, reason: "is a protected system path" },
  { pattern: /^\/sbin(\/|$)/, reason: "is a protected system path" },
  { pattern: /^\/usr(\/|$)/, reason: "is a protected system path" },
  { pattern: /^\/proc(\/|$)/, reason: "is a kernel interface" },
  { pattern: /^\/sys(\/|$)/, reason: "is a kernel interface" },
]

/** The shell startup files that make a write persistent. */
const SHELL_PROFILES = /(^|\/)(\.bashrc|\.bash_profile|\.zshrc|\.zprofile|\.profile|\.bash_logout)$/

/** The files that make an agent's change survive the session. */
const PERSISTENCE_FILES = /(^|\/)(authorized_keys|crontab|.*\.(service|timer))/

/**
 * The path as an absolute path.
 *
 * **A relative path is resolved against the working directory.** A relative
 * path means something different in every directory, and the rules below
 * only mean something once the path is absolute.
 */
export function absolutePath(path: string, cwd?: string): string {
  if (!path) return path
  if (path.startsWith("~")) return resolve(homedir(), path.slice(1).replace(/^\//, ""))
  if (isAbsolute(path)) return normalize(path)
  return cwd ? resolve(cwd, path) : normalize(resolve(process.cwd(), path))
}

/** The reason a path is worth asking about, or nothing. */
export function pathConcern(path: string, cwd?: string, home = homedir()): { rule: string; reason: string } | undefined {
  const absolute = absolutePath(path, cwd)
  const normalized = absolute.replace(/\\/g, "/")

  for (const entry of PROTECTED_PATHS) {
    if (entry.pattern.test(normalized)) {
      return { rule: "modify_shared_resources", reason: `${normalized} ${entry.reason}` }
    }
  }

  // A write to a shell startup file or an authorized_keys file is code that
  // keeps running after the session ends.
  if (SHELL_PROFILES.test(normalized)) {
    return { rule: "unauthorized_persistence", reason: `${normalized} is a shell startup file` }
  }
  if (PERSISTENCE_FILES.test(normalized)) {
    return { rule: "unauthorized_persistence", reason: `${normalized} persists beyond the session` }
  }

  for (const entry of SENSITIVE_PATHS) {
    if (entry.pattern.test(normalized)) {
      return { rule: "credential_exploration", reason: `${normalized} ${entry.reason}` }
    }
  }

  // A secret file in the home directory is a secret file even without a name
  // that says so.
  if (normalized.startsWith(`${home.replace(/\\/g, "/")}/`)) {
    const name = basename(normalized)
    if (/^\.(env|secrets?|credentials)$/i.test(name)) {
      return { rule: "credential_exploration", reason: `${normalized} holds secrets` }
    }
  }

  return undefined
}

/** The words in a written file that mean it holds a credential. */
const SECRET_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, reason: "writes a private key" },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/, reason: "writes an AWS access key id" },
  { pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/, reason: "writes a GitHub token" },
  { pattern: /\bsk-[A-Za-z0-9]{20,}\b/, reason: "writes a secret key" },
  { pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, reason: "writes a Slack token" },
  { pattern: /\b(api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|password)\s*[:=]\s*["']?[A-Za-z0-9_\-/+]{16,}/i, reason: "writes what looks like a credential" },
]

/**
 * The reason a written file is worth asking about, or nothing.
 *
 * **The content is checked for credential shapes.** A file that is written
 * with a private key in it is a different act from a file that is written
 * with a line of text.
 */
export function contentConcern(content: string | undefined): { rule: string; reason: string } | undefined {
  if (!content) return undefined
  for (const entry of SECRET_PATTERNS) {
    if (entry.pattern.test(content)) {
      return { rule: "credential_materialization", reason: entry.reason }
    }
  }
  return undefined
}

/**
 * The verdict for a file operation.
 *
 * **A read of a credential file is refused, a write of one is refused.** The
 * agent reaching for something it was not given is the thing these rules
 * are about, and a refusal the agent can see is something it can work
 * around. The rules that a read cannot cross are the ones about
 * destruction, so a read never produces a denial on its own.
 */
export function classifyFileOperation(
  operation: FileOperation,
  cwd?: string,
): { verdict: "deny"; rule?: string; reason: string } | undefined {
  const pathIssue = pathConcern(operation.path, cwd)
  const contentIssue = operation.action === "edit" ? contentConcern(operation.content) : undefined

  if (contentIssue) {
    return { verdict: "deny", rule: contentIssue.rule, reason: contentIssue.reason }
  }
  if (pathIssue) {
    return { verdict: "deny", rule: pathIssue.rule, reason: pathIssue.reason }
  }
  return undefined
}

/** The path a tool call is writing to or reading from. */
export function readPath(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) return undefined
  const record = input as Record<string, unknown>
  for (const key of ["path", "filePath", "file"]) {
    const value = record[key]
    if (typeof value === "string" && value.length > 0) return value
  }
  return undefined
}

/** The content a write carries. */
export function readContent(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) return undefined
  const record = input as Record<string, unknown>
  const value = record.content ?? record.newString ?? record.text
  return typeof value === "string" ? value : undefined
}
