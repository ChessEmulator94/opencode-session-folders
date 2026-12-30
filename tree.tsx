/** @jsxImportSource @opentui/solid */
import type { Context } from "@opencode/plugin/tui/context"
import type { BoxRenderable, InputRenderable, MouseEvent } from "@opentui/core"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import { batch, createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { byUpdatedDay, sections, ungrouped, type Group, type Session, type State } from "./model.ts"
import type { SessionList } from "./sessions.ts"

type SelectableRow =
  | { kind: "new"; key: "new"; title: string }
  | { kind: "group"; key: string; title: string; detail: string; open: boolean; group: Group }
  | { kind: "session"; key: string; title: string; detail: string; parent: string; session: Session }
  | { kind: "start"; key: string; title: string; parent: string; group: Group }
type Row = SelectableRow | { kind: "date"; key: string; title: string }

type Focus = "search" | "tree" | "expand" | "collapse" | "dates"
const isSession = (row: Row): row is Extract<Row, { kind: "session" }> => row.kind === "session"
export type SessionAction = "regroup" | "rename" | "delete"
/** What to restore when the picker reopens after one of its actions. */
export type View = { query: string; selected: string; next?: string; focus: Focus; collapsed: ReadonlySet<string> }
export const createView = (): View => ({ query: "", selected: "new", focus: "search", collapsed: new Set() })

const wheelRows = 3
const focusOrder: Focus[] = ["search", "expand", "collapse", "dates", "tree"]

export function GroupTree(props: {
  context: Context
  state: State
  sessions: SessionList
  expanded: () => ReadonlySet<string>
  setExpanded: (expanded: ReadonlySet<string>) => void
  view: View
  open: (id: string) => void
  create: (group: Group | undefined) => void
  manage: (action: SessionAction, sessions: readonly Session[]) => void
  deleteGroup: (group: Group) => void
  toggleDates: () => void
}) {
  const { context } = props
  const theme = () => context.theme
  const dimensions = useTerminalDimensions()
  const maxRows = () => Math.min(20, Math.max(2, dimensions().height - 15))
  const { view } = props
  const { list: sessions, status } = props.sessions
  const initialQuery = view.query
  // Where to go if the highlighted session was deleted.
  const [fallback, setFallback] = createSignal(view.next)
  const [query, setQuery] = createSignal(view.query)
  const [focus, setFocus] = createSignal<Focus>("search")
  const [selected, setSelected] = createSignal(view.selected)
  const [range, setRange] = createSignal<{ anchor: string; keys: Set<string> }>()
  const [searchCollapsed, setSearchCollapsed] = createSignal(view.collapsed)
  const [top, setTop] = createSignal(0)
  const matches = createMemo(() => sections(props.state, sessions(), query()))
  let input: InputRenderable | undefined
  const targets: Partial<Record<Exclude<Focus, "search">, BoxRenderable>> = {}

  const rows = createMemo(() => {
    const filtering = Boolean(query().trim())
    const result: Row[] = filtering ? [] : [{ kind: "new", key: "new", title: "+ New session" }]
    for (const { group, sessions } of matches()) {
      const open = filtering ? !searchCollapsed().has(group.id) : props.expanded().has(group.id)
      const count = `${sessions.length} ${sessions.length === 1 ? "session" : "sessions"}`
      result.push({ kind: "group", key: group.id, title: group.name, detail: group.repo ? `${group.repo} · ${count}` : count, open, group })
      if (!open) continue
      const days = props.state.showDates ? byUpdatedDay(sessions) : [{ title: undefined, sessions }]
      for (const day of days) {
        if (day.title) result.push({ kind: "date", key: `date:${group.id}:${day.title}`, title: day.title })
        for (const session of day.sessions) {
          result.push({ kind: "session", key: `session:${session.id}`, title: session.title, detail: session.repo, parent: group.id, session })
        }
      }
      if (!filtering && group.id !== ungrouped) {
        result.push({ kind: "start", key: `start:${group.id}`, title: "+ New session here", parent: group.id, group })
      }
    }
    return result
  })
  const selectable = createMemo(() => rows().filter((row): row is SelectableRow => row.kind !== "date"))
  const active = createMemo(() => {
    const list = selectable()
    const find = (key?: string) => list.find((row) => row.key === key)
    return find(selected()) ?? find(fallback()) ?? (query().trim() ? list.find((row) => row.kind === "session") : undefined) ?? list[0]
  })
  const deletableGroup = () => {
    const row = active()
    if (focus() === "tree" && row?.kind === "group" && row.group.id !== ungrouped) return row.group
  }
  const selectedRows = createMemo(() => {
    const keys = range()?.keys
    return keys ? rows().filter(isSession).filter((row) => keys.has(row.key)) : []
  })
  // Only the rows on screen are rendered, so long lists stay quick.
  const firstRow = () => Math.max(0, Math.min(top(), rows().length - maxRows()))
  const visibleRows = createMemo(() => rows().slice(firstRow(), firstRow() + maxRows()))
  const thumb = () => {
    const [total, height] = [rows().length, maxRows()]
    if (total <= height) return
    const size = Math.max(1, Math.round((height * height) / total))
    return { size, top: Math.round((firstRow() / (total - height)) * (height - size)) }
  }

  function focusOn(target: Focus) {
    const renderable = target === "search" ? input : targets[target]
    if (!renderable || renderable.isDestroyed) return
    renderable.focus()
    setFocus(target)
  }

  function updateOpen(ids: readonly string[], open: boolean) {
    const old = active()
    setRange(undefined)
    if (query().trim()) {
      const next = new Set(searchCollapsed())
      for (const id of ids) open ? next.delete(id) : next.add(id)
      setSearchCollapsed(next)
    } else {
      const next = new Set(props.expanded())
      for (const id of ids) open ? next.add(id) : next.delete(id)
      props.setExpanded(next)
    }
    if (old && "parent" in old && !open && ids.includes(old.parent)) setSelected(old.parent)
  }

  function toggleAll(open: boolean) {
    updateOpen(matches().map(({ group }) => group.id), open)
  }

  function step(direction: number) {
    setRange(undefined)
    const list = selectable()
    if (!list.length) return
    const index = list.indexOf(active()!)
    if (focus() !== "tree") {
      const groups = list.filter((row) => row.kind === "group")
      const next = query().trim()
        ? list[Math.max(0, index + (direction < 0 ? -1 : 0))]
        : (direction > 0 ? groups[0] : groups.at(-1)) ?? list[0]
      setSelected(next.key)
      focusOn("tree")
      return
    }
    setSelected(list[(index + direction + list.length) % list.length].key)
  }

  function extend(direction: -1 | 1) {
    const current = active()
    if (!current) return
    const list = selectable()
    const visible = list.filter(isSession)
    if (current.kind !== "session") {
      const index = list.indexOf(current)
      const next = (direction > 0 ? list.slice(index + 1) : list.slice(0, index).reverse()).find(isSession)
      if (!next) return
      setRange({ anchor: next.key, keys: new Set([next.key]) })
      setSelected(next.key)
    } else {
      const cursor = visible.indexOf(current)
      const edge = Math.max(0, Math.min(visible.length - 1, cursor + direction))
      const found = visible.findIndex((row) => row.key === range()?.anchor)
      const anchor = found === -1 ? cursor : found
      const included = visible.slice(Math.min(anchor, edge), Math.max(anchor, edge) + 1)
      setRange({ anchor: visible[anchor].key, keys: new Set(included.map((row) => row.key)) })
      setSelected(visible[edge].key)
    }
    focusOn("tree")
  }

  function horizontal(right: boolean): false | void {
    if (focus() !== "tree") return false
    setRange(undefined)
    const row = active()
    if (!row) return
    if (row.kind === "group") {
      if (row.open !== right) updateOpen([row.key], right)
      else if (right) {
        const child = selectable().find((item) => "parent" in item && item.parent === row.key)
        if (child) setSelected(child.key)
      }
    } else if (!right && "parent" in row) setSelected(row.parent)
  }

  /** Remembers the picker as it is now, to restore after an action that replaces it with another dialog. */
  function saveView() {
    const list = selectable()
    const row = active()
    const marked = range()?.keys ?? new Set(row && [row.key])
    const index = row ? list.indexOf(row) : -1
    const isLeft = (entry: SelectableRow) => entry.kind === "session" && !marked.has(entry.key)
    const next = list.slice(index + 1).find(isLeft) ?? list.slice(0, Math.max(0, index)).findLast(isLeft)
    Object.assign(view, { query: query(), selected: row?.key ?? "new", next: next?.key, focus: focus(), collapsed: searchCollapsed() })
  }

  function create(group?: Group) {
    saveView()
    props.create(group)
  }

  function choose(row = active()) {
    if (!row) return
    switch (row.kind) {
      case "new": return create()
      case "start": return create(row.group)
      case "session": return props.open(row.session.id)
      case "group": return updateOpen([row.key], !row.open)
    }
  }

  function changeFocus(direction: number) {
    const index = focusOrder.indexOf(focus())
    focusOn(focusOrder[(index + direction + focusOrder.length) % focusOrder.length])
  }

  function manage(action: SessionAction): false | void {
    const row = active()
    const sessions = range() ? selectedRows().map((entry) => entry.session) : row?.kind === "session" ? [row.session] : []
    if (!sessions.length) return false
    saveView()
    props.manage(action, sessions)
  }

  function deleteGroup(): false | void {
    const group = deletableGroup()
    if (!group) return false
    saveView()
    props.deleteGroup(group)
  }

  function activateControl(target: "expand" | "collapse" | "dates") {
    if (target === "dates") props.toggleDates()
    else toggleAll(target === "expand")
  }

  context.keymap.layer(() => ({
    mode: "modal",
    priority: 10,
    commands: [
      { bind: "up", run: () => step(-1) },
      { bind: "down", run: () => step(1) },
      { bind: "shift+up", run: () => extend(-1) },
      { bind: "shift+down", run: () => extend(1) },
      { bind: "left", run: () => horizontal(false) },
      { bind: "right", run: () => horizontal(true) },
      { bind: "shift+left", run: () => focus() === "search" ? false : toggleAll(false) },
      { bind: "shift+right", run: () => focus() === "search" ? false : toggleAll(true) },
      { bind: "tab", run: () => changeFocus(1) },
      { bind: "shift+tab", run: () => changeFocus(-1) },
      { bind: "return", run: () => {
        const target = focus()
        if (target === "search" || target === "tree") choose()
        else activateControl(target)
      } },
      { bind: "alt+g", run: () => manage("regroup") },
      { bind: "ctrl+r", run: () => manage("rename") },
      { bind: "ctrl+d", run: () => { manage("delete") } },
      { bind: "alt+d", run: deleteGroup },
      { bind: "alt+t", run: props.toggleDates },
    ],
  }))

  useKeyboard((key) => {
    if (focus() === "search" || key.defaultPrevented || key.ctrl || key.meta || key.option || key.super) return
    const text = key.source === "kitty" && [...key.sequence].length !== 1 ? key.name : key.sequence
    if ([...text].length !== 1 || text < " " || text === "\x7f" || text === " ") return
    key.preventDefault()
    key.stopPropagation()
    focusOn("search")
    input?.gotoLineEnd()
    input?.insertText(text)
  })

  function onWheel(event: MouseEvent) {
    const direction = event.scroll?.direction
    if (direction !== "up" && direction !== "down") return
    setTop(Math.max(0, Math.min(firstRow() + (direction === "up" ? -wheelRows : wheelRows), rows().length - maxRows())))
  }

  onMount(() => {
    const timer = setTimeout(() => focusOn(view.focus), 1)
    const controller = new AbortController()
    void props.sessions.refresh(controller.signal)
    onCleanup(() => {
      clearTimeout(timer)
      controller.abort()
    })
  })

  // Keep the highlighted row in sight when it moves or the list around it changes.
  createEffect(() => {
    const index = rows().indexOf(active()!)
    const height = maxRows()
    if (index < 0) return
    setTop((current) => Math.max(index - height + 1, Math.min(current, index)))
  })

  const action = (target: "expand" | "collapse" | "dates", title: () => string) => (
    <box
      ref={(value) => { targets[target] = value }}
      focusable
      flexShrink={0}
      backgroundColor={focus() === target ? theme().background.action.primary.focused : undefined}
      onMouseUp={(event) => {
        if (event.button !== 0) return
        focusOn(target)
        activateControl(target)
      }}
    >
      <text fg={focus() === target ? theme().text.action.primary.focused : theme().text.muted}>{title()}</text>
    </box>
  )

  // OpenCode's dialog shell already provides the top padding.
  return (
    <box flexDirection="column" gap={1} paddingX={3} paddingBottom={1}>
      <box flexDirection="row" justifyContent="space-between">
        <text fg={theme().text.base}><strong>Session groups</strong></text>
        <text fg={theme().text.muted} onMouseUp={() => context.ui.dialog.clear()}>esc</text>
      </box>
      <input
        ref={(value) => { input = value }}
        value={initialQuery}
        placeholder="Search groups or sessions"
        placeholderColor={theme().text.muted}
        textColor={theme().text.formfield.base}
        focusedTextColor={theme().text.formfield.focused}
        focusedBackgroundColor={theme().background.formfield.focused}
        cursorColor={theme().text.formfield.focused}
        onMouseDown={() => setFocus("search")}
        onInput={(value) => batch(() => {
          setQuery(value)
          setSearchCollapsed(new Set<string>())
          setRange(undefined)
          setFallback(undefined)
          setSelected(value.trim() ? "" : "new")
        })}
      />
      <box flexDirection="row" flexWrap="wrap" justifyContent="space-between" columnGap={1}>
        <text fg={theme().text.formfield.selected}>Groups</text>
        <box flexDirection="row" flexWrap="wrap" columnGap={2}>
          {action("expand", () => "Expand all")}
          {action("collapse", () => "Collapse all")}
          {action("dates", () => props.state.showDates ? "Dates: on" : "Dates: off")}
        </box>
      </box>
      <box ref={(value) => { targets.tree = value }} focusable flexDirection="row" onMouseScroll={onWheel}>
        <box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <For each={visibleRows()}>{(row) => {
            if (row.kind === "date") return (
              <box height={1} flexShrink={0} paddingLeft={5}>
                <text fg={theme().hue.accent[200]} wrapMode="none" truncate><strong>{row.title}</strong></text>
              </box>
            )
            const highlighted = () => active()?.key === row.key && (focus() === "tree" || focus() === "search")
            const marked = () => selectedRows().length > 1 && range()?.keys.has(row.key)
            const fg = () => highlighted() ? theme().text.action.primary.focused
              : marked() ? theme().text.action.secondary.focused
              : row.kind === "start" ? theme().text.muted : theme().text.base
            return (
              <box
                flexDirection="row" height={1} flexShrink={0} gap={1} paddingX={1}
                backgroundColor={highlighted() ? theme().background.action.primary.focused : marked() ? theme().background.action.secondary.focused : undefined}
                onMouseUp={(event) => {
                  if (event.button !== 0) return
                  focusOn("tree")
                  setRange(undefined)
                  setSelected(row.key)
                  choose(row)
                }}
              >
                <text
                  flexGrow={1} flexShrink={1} minWidth={0} wrapMode="none" truncate
                  fg={fg()}
                >
                  {row.kind === "group" ? (row.open ? "▾ " : "▸ ") : marked() ? "  ✓ " : "parent" in row ? "    " : ""}{row.title}
                </text>
                <Show when={"detail" in row ? row.detail : undefined}>{(detail) => (
                  <text maxWidth="42%" flexShrink={1} wrapMode="none" truncate fg={highlighted() || marked() ? fg() : theme().text.muted}>{detail()}</text>
                )}</Show>
              </box>
            )
          }}</For>
        </box>
        <Show when={thumb()}>{(bar) => (
          <box width={1} flexShrink={0} paddingTop={bar().top}>
            <box height={bar().size} backgroundColor={theme().text.muted} />
          </box>
        )}</Show>
      </box>
      <Show when={status() !== "ready" || rows().length === 0}>
        <text fg={theme().text.muted}>
          {status() === "loading" ? "Loading sessions…" : status() === "failed" ? "Couldn’t load sessions. Reopen /groups to retry." : "No matching groups or sessions."}
        </text>
      </Show>
      <box flexDirection="column">
        <text fg={theme().text.muted}>↑↓ Move  ·  ←→ Group  ·  Shift+←/→ All  ·  Enter Select</text>
        <box flexDirection="row" flexWrap="wrap" columnGap={2}>
          <text fg={theme().text.muted} onMouseUp={(event) => { if (event.button === 0) manage("regroup") }}>Alt+G Regroup</text>
          <text fg={theme().text.muted} onMouseUp={(event) => { if (event.button === 0) manage("rename") }}>Ctrl+R Rename</text>
          <Show when={deletableGroup()} fallback={
            <text fg={theme().text.muted} onMouseUp={(event) => { if (event.button === 0) manage("delete") }}>Ctrl+D Delete session</text>
          }>
            <text fg={theme().text.muted} onMouseUp={(event) => { if (event.button === 0) deleteGroup() }}>Alt+D Delete group</text>
          </Show>
          <text fg={theme().text.muted} onMouseUp={(event) => { if (event.button === 0) props.toggleDates() }}>Alt+T Dates</text>
        </box>
      </box>
    </box>
  )
}
