/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui"
import type { DialogSelectOption } from "@opencode/plugin/tui/context"
import type { LocationRef } from "@opencode/client"
import { createSignal, onCleanup, onMount } from "solid-js"
import { chooseNewGroup, type NewGroupOption } from "./group-choice.tsx"
import { assign, branchGroup, groupNameError, removeGroup, singleLine, ungrouped, type Group, type Session, type State } from "./model.ts"
import { basename, createSessionList, titleOf } from "./sessions.ts"
import { createView, GroupTree, type SessionAction, type View } from "./tree.tsx"

export default Plugin.define({
  id: "local.session-groups",
  setup(context) {
    const [state, update] = context.storage.store<State>("groups", { initial: { groups: [], assignments: {} } })
    const [startup, updateStartup] = context.storage.memory("startup", { initial: { checked: false } })
    const sessions = createSessionList(context)
    const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(new Set([ungrouped]))
    const defaulted = new Set<string>()
    const dialog = context.ui.dialog

    function toast(message: string, variant: "success" | "warning" | "error") {
      context.ui.toast.show({ message, variant })
    }

    function safely(run: () => Promise<void>) {
      return run().catch((error: unknown) => toast(error instanceof Error ? error.message : "Unable to finish that session action.", "error"))
    }

    function expand(id: string) {
      setExpanded((current) => new Set(current).add(id))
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

    function openSession(id: string) {
      dialog.clear()
      context.ui.router.navigate({ type: "session", sessionID: id })
    }

    // The current branch's group starts expanded, but stays closed if the user collapses it later.
    async function expandBranchGroup() {
      const branch = await suggestedGroup(workingLocation())
      if (!branch || defaulted.has(branch.id)) return
      defaulted.add(branch.id)
      if (state.groups.some((group) => group.id === branch.id)) expand(branch.id)
    }

    /** Opens the picker. Pass the view of an earlier picker to return to the same search and highlighted row. */
    function browse(view: View = createView()) {
      dialog.show(() => (
        <GroupTree
          context={context}
          state={state}
          sessions={sessions}
          expanded={expanded}
          setExpanded={setExpanded}
          view={view}
          open={openSession}
          create={(group) => void safely(() => newSession(group, view))}
          manage={(action, sessions) => void safely(() => manage(action, sessions, view))}
          deleteGroup={(group) => void safely(() => deleteGroup(group, view))}
          toggleDates={() => void safely(() => update((draft) => { draft.showDates = !draft.showDates }))}
        />
      ))
      dialog.set({ size: "large", centered: true })
      void expandBranchGroup()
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

    // Like the built-in /new, a chat started from another chat keeps its agent, model and effort.
    function currentChoices() {
      const id = activeID()
      if (!id) return {}
      const model = context.ui.model.current()
      return {
        agent: context.data.session.get(id)?.agent,
        model: model && { providerID: model.providerID, id: model.modelID, variant: model.variant },
      }
    }

    async function newSession(group: Group | undefined, view: View) {
      const location = workingLocation()
      const selected = group ?? await chooseForNew(location)
      if (selected === undefined) return browse(view)
      const title = await dialog.prompt({
        title: "Name this session",
        description: `${selected ? `Group: ${selected.name}. ` : ""}Leave blank to use an automatic title.`,
        placeholder: "Session name",
      })
      if (title === undefined) return browse(view)

      const session = await context.client.session.create({
        location,
        title: singleLine(title) || undefined,
        ...currentChoices(),
      })
      if (selected) {
        try {
          await update((draft) => assign(draft, session.id, selected))
          expand(selected.id)
        } catch {
          toast("The session was created, but its group couldn’t be saved. Use /regroup to try again.", "warning")
        }
      }
      openSession(session.id)
    }

    async function regroup(sessions: readonly Pick<Session, "id" | "title">[], view?: View) {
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
      if (view) browse(view)
    }

    async function deleteGroup(group: Group, view: View) {
      const name = group.repo ? `${group.name} (${group.repo})` : group.name
      const confirmed = await dialog.confirm({
        title: "Delete group?",
        message: `Delete “${name}”? Its sessions will move to Ungrouped. No chat history will be deleted.`,
        label: { confirm: "Delete group", cancel: "Cancel" },
      })
      if (confirmed) {
        try {
          await update((draft) => removeGroup(draft, group.id))
          toast(`Deleted group “${name}”.`, "success")
        } catch {
          toast(`Couldn’t delete group “${name}”. Try again.`, "error")
        }
      }
      browse(view)
    }

    async function deleteSessions(targets: readonly Session[]) {
      const count = targets.length
      const confirmed = count === 1
        ? await dialog.confirm({
            title: "Delete session?",
            message: `This permanently deletes “${targets[0].title}” and its history.`,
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
      for (const session of targets) {
        try {
          await context.client.session.remove({ sessionID: session.id })
          removed.push(session.id)
        } catch (reason) {
          error = reason
        }
      }
      for (const id of removed) {
        sessions.forget(id)
        context.ui.tabs.close(id)
      }
      if (removed.some((id) => activeID() === id)) context.ui.router.navigate({ type: "home" })
      if (removed.length === count) toast(count === 1 ? "Session deleted." : `Deleted ${count} sessions.`, "success")
      else if (count === 1 && error instanceof Error) toast(`Couldn’t delete the session: ${error.message}`, "error")
      else toast(`Deleted ${removed.length} of ${count} sessions. The others couldn’t be deleted.`, removed.length ? "warning" : "error")
    }

    async function manage(action: SessionAction, targets: readonly Session[], view: View) {
      if (action === "regroup") return regroup(targets, view)
      if (action === "rename") {
        if (targets.length !== 1) {
          toast("Select one session to rename.", "warning")
          return
        }
        const [session] = targets
        const input = await dialog.prompt({ title: "Rename session", placeholder: "Session title", value: session.title })
        const title = singleLine(input ?? "")
        if (title && title !== session.title) {
          await context.client.session.update({ sessionID: session.id, title })
          toast("Session renamed.", "success")
        }
      } else await deleteSessions(targets)
      browse(view)
    }

    const openGroups = () => browse()

    // A session can also be deleted from OpenCode's own list, or by another terminal.
    const stopListening = context.data.on("session.deleted", ({ data: { sessionID } }) => {
      sessions.forget(sessionID)
      if (state.assignments[sessionID]) void safely(() => update((draft) => assign(draft, sessionID, null)))
    })

    // Replace these built-in commands by ID so autocomplete lists each only once.
    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "session.new",
          title: "New session",
          description: "Open the session groups picker",
          group: "Session",
          palette: true,
          slash: { name: "new" },
          suggested: () => Boolean(activeID()),
          run: openGroups,
        },
        {
          id: "session.clear",
          title: "Clear session",
          description: "Open the session groups picker",
          group: "Session",
          palette: true,
          slash: { name: "clear" },
          run: openGroups,
        },
      ],
    }))

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        { id: "local.session-groups.browse", title: "Browse session groups", bind: "ctrl+n", palette: true, slash: { name: "groups" }, run: openGroups },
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

    const removeSlot = context.ui.slot({
      append: "app",
      render: () => {
        onMount(() => {
          if (startup.checked) return
          updateStartup((draft) => { draft.checked = true })
          // Let the app finish mounting, so that it has settled on a screen.
          const timer = setTimeout(() => {
            if (context.ui.router.current().type === "home" && context.keymap.mode.current() === "base") browse()
          })
          onCleanup(() => clearTimeout(timer))
        })
        return null
      },
    })
    return () => {
      stopListening()
      removeSlot()
    }
  },
})
