/**
 * opencode-classifier: what the classifier decided, in the sidebar.
 *
 * A classifier is invisible while it works. The command runs, or it stops,
 * and either way the person watching sees a decision they did not make. The
 * counters make the decision legible: how many commands were allowed, how
 * many were denied, how many went to the person, and how many the cache
 * answered without asking the model at all.
 *
 * The panel is at the top of the sidebar, right under the session name,
 * because it answers the question the eye asks first - is the classifier
 * doing anything, and is it letting things through?
 */
import type { Plugin } from "@opencode/plugin/tui"
import { createEffect, createSignal, onCleanup } from "solid-js"
import { emptyCounters, readCounters, type Counters } from "./stats.ts"

type PluginDefinition = Plugin.Definition

/** How often the counters are re-read. The other half writes them in batches. */
const TICK_MS = 1000

const plugin: PluginDefinition = {
  id: "opencode-classifier",
  async setup(ctx) {
    const [counters, setCounters] = createSignal<Counters>(emptyCounters())

    const currentSessionID = () => {
      const route = ctx.ui.router.current()
      return route.type === "session" ? route.sessionID : undefined
    }

    const refresh = () => {
      const sessionID = currentSessionID()
      if (!sessionID) {
        setCounters(emptyCounters())
        return
      }
      setCounters(readCounters(sessionID))
    }

    createEffect(() => {
      currentSessionID()
      refresh()
    })

    const timer = setInterval(refresh, TICK_MS)
    onCleanup(() => clearInterval(timer))

    ctx.ui.slot({
      prepend: "sidebar.content",
      render: () => {
        const value = counters()
        const total = value.allowed + value.denied + value.unavailable
        if (total === 0) return null
        return (
          <box flexDirection="column" gap={0}>
            <text fg="gray">{`🛡 ${total} classified`}</text>
            <text fg="green">{`  ✓ ${value.allowed} allowed`}</text>
            <text fg="red">{`  ✗ ${value.denied} blocked`}</text>
            <text fg="red">{`    ⛨ ${value.hardDenied} hard`}</text>
            <text fg="red">{`    ⚠ ${value.softDenied} soft`}</text>
            <text fg="cyan">{`  ⚡ ${value.cached} cached`}</text>
            {value.unavailable > 0 && (
              <text fg="yellow">{`  ⏳ ${value.unavailable} classifier down`}</text>
            )}
          </box>
        )
      },
    })
  },
}

export default plugin
