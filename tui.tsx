/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui"
import type { DialogSelectOption } from "@opencode/plugin/tui/context"
import type { LocationRef, SessionInfo } from "@opencode/client"
import { onCleanup, onMount } from "solid-js"
import { chooseNewGroup, type NewGroupOption } from "./group-choice.tsx"
import { promptSessionName } from "./session-name.tsx"
import { assign, branchGroup, groupNameError, removeGroup, singleLine, ungrouped, type Group, type Session, type State } from "./model.ts"
import { GroupTree, type SessionAction } from "./tree.tsx"

const basename = (path: string) => path.split(/[/\\]/).filter(Boolean).at(-1) ?? path
const titleOf = (session: SessionInfo) => singleLine(session.title ?? "") || "Untitled session"

export default Plugin.define({
  id: "local.session-groups",
  setup(context) {
    const [state, update] = context.storage.store<State>("groups", { initial: { groups: [], assignments: {} } })
    const [startup, updateStartup] = context.storage.memory("startup", { initial: { checked: false } })
    const expanded = new Set([ungrouped])
    const defaulted = new Set<string>()
    const dialog = context.ui.dialog

    function toast(message: string, variant: "success" | "warning" | "error") {
      context.ui.toast.show({ message, variant })
    }

    function safely(run: () => Promise<void>) {
      return run().catch((error: unknown) => toast(error instanceof Error ? error.message : "Unable to finish that session action.", "error"))
    }

    function activeID() {
      const current = context.ui.router.current()
      return current.type === "session" ? current.sessionID : undefined
    }

    function workingLocation(): LocationRef {
      const id = activeID()
      if (id) {
        const session = context.data.session.get(id)
        if (session) return session.location
      }
      return context.location ?? context.data.location.default()
    }

    async function suggestedGroup(location: LocationRef) {
      try {
        const [vcs, info] = await Promise.all([
          context.client.vcs.get({ location }),
          context.client.location.get({ location }),
        ])
        const name = vcs.data.branch.current
        return name ? branchGroup(info.project.id, name, basename(info.project.canonical)) : undefined
      } catch {
        // The group picker still works for non-Git or unavailable locations.
        return undefined
      }
    }

    async function loadSessions(signal: AbortSignal): Promise<Session[]> {
      const projects = context.data.project.sync().catch(() => undefined)
      const sessions = new Map<string, SessionInfo>()

      // The TUI maintains a live session cache. It is the most reliable source for
      // plugin dialogs because it is already hydrated from the active OpenCode client.
      for (const session of context.data.session.list()) {
        if (!session.parentID && !session.time.archived) sessions.set(session.id, session)
      }

      // Keep the API fallback for clients whose live cache has not populated yet.
      try {
        let cursor: string | undefined
        do {
          const page = await context.client.session.list(cursor ? { cursor } : { limit: 100, parentID: null, archived: false }, { signal })
          for (const session of page.data) sessions.set(session.id, session)
          cursor = page.cursor.next ?? undefined
        } while (cursor)
      } catch (error) {
        if (!sessions.size) throw error
      }

      await projects
      return [...sessions.values()].map((session) => {
        const project = context.data.project.get(session.projectID)
        return {
          id: session.id,
          title: titleOf(session),
          repo: singleLine(project?.name ?? basename(project?.canonical ?? session.location.directory)),
          updatedAt: session.time.updated,
        }
      })
    }

    function openSession(id: string) {
      dialog.clear()
      context.ui.router.navigate({ type: "session", sessionID: id })
    }

    async function browse(query = "", shouldOpen?: () => boolean) {
      const branch = await suggestedGroup(workingLocation())
      if (shouldOpen && !shouldOpen()) return
      if (branch && !defaulted.has(branch.id)) {
        if (state.groups.some((group) => group.id === branch.id)) expanded.add(branch.id)
        defaulted.add(branch.id)
      }
      dialog.show(() => (
        <GroupTree
          context={context}
          state={state}
          expanded={expanded}
          query={query}
          load={loadSessions}
          open={openSession}
          create={(group, search) => void safely(() => newSession(group, search))}
          manage={(action, sessions, search) => void safely(() => manage(action, sessions, search))}
          deleteGroup={(group, search) => void safely(() => deleteGroup(group, search))}
          toggleDates={() => void safely(() => update((draft) => { draft.showDates = !draft.showDates }))}
        />
      ))
      dialog.set({ size: "large", centered: true })
    }

    async function makeNamedGroup(): Promise<Group | undefined> {
      let value = ""
      while (true) {
        const input = await dialog.prompt({ title: "Create a group", placeholder: "e.g. Release prep", value })
        if (input === undefined) return
        value = singleLine(input)
        const error = groupNameError(state, value)
        if (!error) return { id: `named:${crypto.randomUUID()}`, name: value }
        await dialog.alert({ title: "Choose a group name", message: error })
      }
    }

    function groupOptions(omit?: string): DialogSelectOption<string>[] {
      return state.groups.filter((group) => group.id !== omit).map((group) => ({
        value: group.id,
        title: group.name,
        description: group.repo,
      }))
    }

    async function chooseForNew(location: LocationRef): Promise<Group | null | undefined> {
      const branch = await suggestedGroup(location)
      const options: NewGroupOption[] = []
      if (branch) options.push({
        value: "branch",
        title: branch.name,
        newGroup: !state.groups.some((group) => group.id === branch.id),
        description: branch.repo,
        category: "Suggested from your branch",
      })
      options.push(
        { value: "existing", title: "Choose an existing group", disabled: state.groups.length === 0, category: "Other options" },
        { value: "new", title: "Create a new group", category: "Other options" },
        { value: ungrouped, title: "Continue without a group", category: "Other options" },
      )
      const choice = await chooseNewGroup(context, options, branch ? "branch" : "new")
      if (choice === "branch") return branch
      if (choice === "new") return makeNamedGroup()
      if (choice === ungrouped) return null
      if (choice === "existing") {
        const id = await dialog.select({ title: "Choose an existing group", placeholder: "Search groups", options: groupOptions() })
        return state.groups.find((group) => group.id === id)
      }
    }

    async function newSession(group: Group | undefined, query: string) {
      const location = workingLocation()
      const selected = group ?? await chooseForNew(location)
      if (selected === undefined) return browse(query)
      const title = await promptSessionName(context, selected?.name)
      if (title === undefined) return browse(query)

      const session = await context.client.session.create({ location, title: singleLine(title) || undefined })
      if (selected) {
        try {
          await update((draft) => assign(draft, session.id, selected))
          expanded.add(selected.id)
        } catch {
          toast("The session was created, but its group couldn’t be saved. Use /regroup to try again.", "warning")
        }
      }
      openSession(session.id)
    }

    async function regroup(sessions: readonly Pick<Session, "id" | "title">[], query?: string) {
      const membership = sessions.map((session) => state.assignments[session.id])
      const current = membership.every((id) => id === membership[0]) ? membership[0] : undefined
      const options = groupOptions(current)
      options.push({ value: "new", title: "+ Create a group" })
      if (membership.some(Boolean)) options.push({ value: ungrouped, title: "Ungrouped", description: "Remove group assignments" })
      const title = sessions.length === 1 ? `Move session to group · ${sessions[0].title}` : `Move ${sessions.length} sessions to group`
      const choice = await dialog.select({ title, placeholder: "Search groups", options })
      const group = choice === ungrouped ? null : choice === "new" ? await makeNamedGroup() : state.groups.find((item) => item.id === choice)
      if (group !== undefined) {
        await update((draft) => {
          for (const session of sessions) assign(draft, session.id, group)
        })
        const moved = sessions.length === 1 ? "Moved" : `Moved ${sessions.length} sessions`
        toast(`${moved} to ${group?.name ?? "Ungrouped"}.`, "success")
      }
      if (query !== undefined) await browse(query)
    }

    async function deleteGroup(group: Group, query: string) {
      const name = group.repo ? `${group.name} (${group.repo})` : group.name
      const confirmed = await dialog.confirm({
        title: "Delete group?",
        message: `Delete “${name}”? Its sessions will move to Ungrouped. No chat history will be deleted.`,
        label: { confirm: "Delete group", cancel: "Cancel" },
      })
      if (confirmed) {
        try {
          await update((draft) => removeGroup(draft, group.id))
          expanded.delete(group.id)
          toast(`Deleted group “${name}”.`, "success")
        } catch {
          toast(`Couldn’t delete group “${name}”. Try again.`, "error")
        }
      }
      await browse(query)
    }

    async function deleteSessions(sessions: readonly Session[]) {
      const count = sessions.length
      const confirmed = count === 1
        ? await dialog.confirm({
            title: "Delete session?",
            message: `This permanently deletes “${sessions[0].title}” and its history.`,
            label: { confirm: "Delete session", cancel: "Cancel" },
          })
        : await dialog.select({
            title: `Delete ${count} sessions?`, current: "cancel",
            options: [
              { title: "Cancel", value: "cancel" },
              { title: `Permanently delete ${count} sessions and their histories`, value: "delete" },
            ],
          }) === "delete"
      if (!confirmed) return

      const removed: string[] = []
      let error: unknown
      for (const session of sessions) {
        try {
          await context.client.session.remove({ sessionID: session.id })
          removed.push(session.id)
        } catch (reason) {
          error = reason
        }
      }
      for (const id of removed) context.ui.tabs.close(id)
      if (removed.some((id) => activeID() === id)) context.ui.router.navigate({ type: "home" })
      if (removed.length) {
        try {
          await update((draft) => { for (const id of removed) assign(draft, id, null) })
        } catch {
          toast("Couldn’t clear saved group assignments for the deleted sessions.", "warning")
        }
      }
      if (removed.length === count) toast(count === 1 ? "Session deleted." : `Deleted ${count} sessions.`, "success")
      else if (count === 1 && error instanceof Error) toast(`Couldn’t delete the session: ${error.message}`, "error")
      else toast(`Deleted ${removed.length} of ${count} sessions. The others couldn’t be deleted.`, removed.length ? "warning" : "error")
    }

    async function manage(action: SessionAction, sessions: readonly Session[], query: string) {
      if (action === "regroup") return regroup(sessions, query)
      if (action === "rename") {
        if (sessions.length !== 1) {
          toast("Select one session to rename.", "warning")
          return
        }
        const [session] = sessions
        const input = await dialog.prompt({ title: "Rename session", placeholder: "Session title", value: session.title })
        const title = singleLine(input ?? "")
        if (title && title !== session.title) {
          await context.client.session.update({ sessionID: session.id, title })
          toast("Session renamed.", "success")
        }
      } else await deleteSessions(sessions)
      await browse(query)
    }

    const openGroups = () => safely(() => browse())

    // Replace the built-in command by ID so autocomplete only offers one /new.
    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [{
        id: "session.new",
        title: "New session",
        description: "Open the session groups picker",
        group: "Session",
        palette: true,
        slash: { name: "new" },
        suggested: () => Boolean(activeID()),
        run: openGroups,
      }],
    }))

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        { id: "local.session-groups.browse", title: "Browse session groups", bind: "ctrl+n", palette: true, slash: { name: "groups", aliases: ["clear"] }, run: openGroups },
        {
          id: "local.session-groups.regroup",
          title: "Move this session to a group",
          palette: true,
          slash: { name: "regroup" },
          enabled: () => {
            const id = activeID()
            return Boolean(id && !context.data.session.get(id)?.parentID)
          },
          run: () => safely(async () => {
            const id = activeID()
            if (!id) return
            const session = context.data.session.get(id) ?? await context.client.session.get({ sessionID: id })
            if (!session.parentID) await regroup([{ id, title: titleOf(session) }])
          }),
        },
      ],
    }))

    return context.ui.slot({
      append: "app",
      render: () => {
        let disposed = false
        onCleanup(() => { disposed = true })
        onMount(() => {
          if (startup.checked) return
          updateStartup((draft) => { draft.checked = true })
          const canOpen = () => !disposed && context.ui.router.current().type === "home" && context.keymap.mode.current() === "base"
          if (canOpen()) void safely(() => browse("", canOpen))
        })
        return null
      },
    })
  },
})
