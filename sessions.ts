import type { Context } from "@opencode/plugin/tui/context"
import type { SessionInfo } from "@opencode/client"
import { createSignal, untrack } from "solid-js"
import { singleLine, type Session } from "./model.ts"

export type LoadStatus = "loading" | "ready" | "failed"
export type SessionList = ReturnType<typeof createSessionList>

const pageSize = 100

export const basename = (path: string) => path.split(/[/\\]/).filter(Boolean).at(-1) ?? path
export const titleOf = (session: SessionInfo) => singleLine(session.title ?? "") || "Untitled session"

/**
 * Every root session across projects. The terminal UI already caches some of them, so those show at once while the
 * rest load. The list is a snapshot, so rows don't move under the cursor while sessions in the background update.
 */
export function createSessionList(context: Context) {
  let fetched = new Map<string, SessionInfo>()
  let previous = new Map<string, Session>()
  const [list, setList] = createSignal<readonly Session[]>([])
  const [status, setStatus] = createSignal<LoadStatus>("loading")

  function toSession(info: SessionInfo): Session {
    const project = context.data.project.get(info.projectID)
    const next = {
      id: info.id,
      title: titleOf(info),
      repo: singleLine(project?.name ?? basename(project?.canonical ?? info.location.directory)),
      updatedAt: info.time.updated,
    }
    // Keep unchanged objects so their rows aren't rebuilt.
    const old = previous.get(info.id)
    const same = old && old.title === next.title && old.repo === next.repo && old.updatedAt === next.updatedAt
    return same ? old : next
  }

  function snapshot() {
    untrack(() => {
      const merged = new Map(fetched)
      for (const live of context.data.session.list()) {
        const known = merged.get(live.id)
        if (live.parentID || live.time.archived) merged.delete(live.id)
        else if (!known || live.time.updated >= known.time.updated) merged.set(live.id, live)
      }
      const sessions = [...merged.values()].map(toSession)
      previous = new Map(sessions.map((session) => [session.id, session]))
      setList(sessions)
    })
  }

  async function refresh(signal: AbortSignal) {
    snapshot()
    try {
      const next = new Map<string, SessionInfo>()
      const projects = context.data.project.sync().catch(() => undefined)
      let cursor: string | undefined
      do {
        const page = await context.client.session.list(
          // A cursor carries the filters of the first request, but not its limit.
          cursor ? { cursor, limit: pageSize } : { limit: pageSize, parentID: null, archived: false },
          { signal },
        )
        for (const session of page.data) next.set(session.id, session)
        cursor = page.data.length < pageSize ? undefined : page.cursor.next ?? undefined
      } while (cursor)
      await projects
      if (signal.aborted) return
      fetched = next
      snapshot()
      setStatus("ready")
    } catch {
      if (!signal.aborted) setStatus("failed")
    }
  }

  function forget(id: string) {
    fetched.delete(id)
    previous.delete(id)
    setList((sessions) => sessions.filter((session) => session.id !== id))
  }

  return { list, status, refresh, forget }
}
