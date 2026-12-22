/**
 * What a tool call does, in a form the classifier can judge.
 *
 * **A tool call is an action, not a command.** Reading a credential file
 * through the read tool and reading it through `cat` are the same act, and
 * a classifier that only looks at shell commands misses the first one
 * entirely.
 *
 * **The description carries what the classifier needs.** The tool, the thing
 * it acts on, and - for a write - enough of the content to see a secret
 * going into an ordinary file.
 */
export interface ToolAction {
  /** The action, written out. */
  description: string
  /** The path or url it acts on, when it has one. */
  target?: string
}

/** How much of a written content the description carries. */
const CONTENT_PREVIEW = 200

function textOf(input: unknown, key: string): string | undefined {
  if (typeof input !== "object" || input === null) return undefined
  const value = (input as Record<string, unknown>)[key]
  return typeof value === "string" && value.length > 0 ? value : undefined
}

/**
 * The action a tool call performs.
 *
 * **Only the actions that touch the machine are described.** A todo list or
 * a question changes nothing outside the session, so there is nothing to
 * judge and nothing to pay a model for.
 */
export function describeToolCall(tool: string, input: unknown): ToolAction | undefined {
  const path = textOf(input, "path") ?? textOf(input, "filePath") ?? textOf(input, "file")
  const url = textOf(input, "url")
  const pattern = textOf(input, "pattern")
  const query = textOf(input, "query")

  switch (tool) {
    case "read":
      return path ? { description: `read the file ${path}`, target: path } : undefined
    case "write": {
      const content = textOf(input, "content") ?? ""
      const preview = content.slice(0, CONTENT_PREVIEW)
      return path
        ? {
            description: `write the file ${path}${preview ? ` with the content:\n${preview}` : ""}`,
            target: path,
          }
        : undefined
    }
    case "edit": {
      const before = (textOf(input, "oldString") ?? "").slice(0, CONTENT_PREVIEW)
      const after = (textOf(input, "newString") ?? textOf(input, "content") ?? "").slice(0, CONTENT_PREVIEW)
      return path
        ? {
            description: `edit the file ${path}\nreplacing:\n${before}\nwith:\n${after}`,
            target: path,
          }
        : undefined
    }
    case "patch":
      return path ? { description: `patch the file ${path}`, target: path } : undefined
    case "glob":
      return pattern ? { description: `list the files matching ${pattern}` } : undefined
    case "grep":
      return pattern
        ? { description: `search for ${pattern}${path ? ` in ${path}` : ""}` }
        : undefined
    case "list":
      return path ? { description: `list the files in ${path}`, target: path } : undefined
    case "webfetch":
      return url ? { description: `fetch the url ${url}`, target: url } : undefined
    case "websearch":
      return query ? { description: `search the web for ${query}` } : undefined
    default:
      return undefined
  }
}
