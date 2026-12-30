/** @jsxImportSource @opentui/solid */
import type { Context, DialogSelectOption } from "@opencode/plugin/tui/context"
import type { InputRenderable } from "@opentui/core"
import { useTerminalDimensions } from "@opentui/solid"
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"

export type NewGroupOption = DialogSelectOption<string> & { newGroup?: boolean }
const sizes = [["medium", 60], ["large", 88], ["xlarge", 116]] as const
const gutter = 8
declare const Bun: { stringWidth(text: string): number } | undefined
const cells = (text: string) => typeof Bun === "undefined" ? [...text].length : Bun.stringWidth(text)
const suffix = (option: NewGroupOption) => option.newGroup ? " (new)" : ""

function label(option: NewGroupOption, width: number) {
  const marker = suffix(option)
  const full = option.title + marker
  if (cells(full) + cells(option.description ?? "") + 2 <= width) {
    return option.description ? `${full}  ${option.description}` : full
  }
  const limit = width * 2 - 2
  if (cells(full) <= limit) return full
  const budget = limit - cells(marker) - 1
  const chars = [...option.title]
  const take = (chars: string[], max: number) => {
    let result = ""
    for (const char of chars) {
      if (cells(result + char) > max) break
      result += char
    }
    return result
  }
  const left = take(chars, Math.ceil(budget / 2))
  const right = [...take(chars.reverse(), Math.floor(budget / 2))].reverse().join("")
  return `${left}…${right}${marker}`
}

export function chooseNewGroup(context: Context, options: NewGroupOption[], current: string) {
  return new Promise<string | undefined>((resolve) => {
    const done = (value: string) => {
      resolve(value)
      context.ui.dialog.clear()
    }
    context.ui.dialog.show(() => <GroupChoice context={context} options={options} current={current} pick={done} />, () => resolve(undefined))
  })
}

function GroupChoice(props: { context: Context; options: NewGroupOption[]; current: string; pick: (value: string) => void }) {
  const { context } = props
  const theme = () => context.theme
  const dimensions = useTerminalDimensions()
  const available = props.options.filter((option) => !option.disabled)
  const wanted = Math.max(...available.map((option) => cells(option.title + suffix(option)) + (option.description ? cells(option.description) + 2 : 0))) + gutter
  const width = () => Math.max(12, dimensions().width - 2)
  const layout = () => sizes.find(([, size]) => size >= Math.min(wanted, width())) ?? sizes[2]
  const labelWidth = () => Math.max(4, Math.min(layout()[1], width()) - gutter)
  const [query, setQuery] = createSignal("")
  const [index, setIndex] = createSignal(Math.max(0, available.findIndex((option) => option.value === props.current)))
  const matches = createMemo(() => available.filter((option) => `${option.title} ${option.description ?? ""}`.toLowerCase().includes(query().trim().toLowerCase())))
  let input: InputRenderable | undefined

  createEffect(() => context.ui.dialog.set({ size: layout()[0], centered: true }))
  onMount(() => {
    const timer = setTimeout(() => { if (!input?.isDestroyed) input?.focus() }, 1)
    onCleanup(() => clearTimeout(timer))
  })

  function move(direction: number) {
    const count = matches().length
    if (count) setIndex((current) => (current + direction + count) % count)
  }

  context.keymap.layer(() => ({
    mode: "modal",
    priority: 10,
    commands: [
      { bind: "up", run: () => move(-1) },
      { bind: "down", run: () => move(1) },
      { bind: "ctrl+p", run: () => move(-1) },
      { bind: "ctrl+n", run: () => move(1) },
      { bind: "return", run: () => { const selected = matches()[index()]; if (selected) props.pick(selected.value) } },
    ],
  }))

  return (
    <box flexDirection="column" paddingX={3} paddingBottom={1} gap={1}>
      <box flexDirection="row" justifyContent="space-between" gap={1}>
        <text fg={theme().text.base}><strong>New session · Choose a group</strong></text>
        <text fg={theme().text.muted} flexShrink={0} onMouseUp={() => context.ui.dialog.clear()}>esc</text>
      </box>
      <input
        ref={(value) => { input = value }}
        placeholder="Search"
        placeholderColor={theme().text.muted}
        focusedTextColor={theme().text.formfield.focused}
        focusedBackgroundColor={theme().background.formfield.focused}
        onInput={(value) => { setQuery(value); setIndex(0) }}
      />
      <box flexDirection="column">
        <For each={matches()}>{(option, position) => {
          const active = () => index() === position()
          return (
            <>
              <Show when={option.category !== matches()[position() - 1]?.category}>
                <box paddingTop={position() ? 1 : 0}>
                  <text fg={theme().text.formfield.selected}><strong>{option.category}</strong></text>
                </box>
              </Show>
              <box
                flexDirection="column" paddingX={1}
                backgroundColor={active() ? theme().background.action.primary.focused : undefined}
                onMouseUp={(event) => { if (event.button === 0) props.pick(option.value) }}
              >
                <text wrapMode="char" fg={active() ? theme().text.action.primary.focused : theme().text.base}>
                  {label(option, labelWidth())}
                </text>
              </box>
            </>
          )
        }}</For>
        <Show when={!matches().length}><text fg={theme().text.muted}>No matching options.</text></Show>
      </box>
    </box>
  )
}
