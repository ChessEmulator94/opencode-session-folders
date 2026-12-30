/** @jsxImportSource @opentui/solid */
import type { Context } from "@opencode/plugin/tui/context"
import type { InputRenderable } from "@opentui/core"
import { onCleanup, onMount } from "solid-js"

export function promptSessionName(context: Context, group?: string) {
  return new Promise<string | undefined>((resolve) => {
    const submit = (value: string) => {
      resolve(value)
      context.ui.dialog.clear()
    }
    context.ui.dialog.show(() => <SessionName context={context} group={group} submit={submit} />, () => resolve(undefined))
  })
}

function SessionName({ context, group, submit }: { context: Context; group?: string; submit: (value: string) => void }) {
  const theme = () => context.theme
  let input: InputRenderable | undefined
  const confirm = () => submit(input?.value ?? "")

  onMount(() => {
    const timer = setTimeout(() => { if (!input?.isDestroyed) input?.focus() }, 1)
    onCleanup(() => clearTimeout(timer))
  })
  context.keymap.layer(() => ({ mode: "modal", priority: 10, commands: [{ bind: "return", run: confirm }] }))

  return (
    <box flexDirection="column" paddingX={3} paddingBottom={1} gap={1}>
      <box flexDirection="row" justifyContent="space-between">
        <text fg={theme().text.base}><strong>Name this session</strong></text>
        <text fg={theme().text.muted} onMouseUp={(event) => { if (event.button === 0) context.ui.dialog.clear() }}>esc</text>
      </box>
      <text fg={theme().text.base}>{group ? `Group: ${group}. ` : ""}Leave blank to use an automatic title.</text>
      <input
        ref={(value) => { input = value }}
        placeholder="Session name"
        placeholderColor={theme().text.muted}
        textColor={theme().text.formfield.base}
        focusedTextColor={theme().text.formfield.focused}
        focusedBackgroundColor={theme().background.formfield.focused}
        cursorColor={theme().text.formfield.focused}
      />
      <text fg={theme().text.base} onMouseUp={(event) => { if (event.button === 0) confirm() }}>
        submit <span style={{ fg: theme().text.muted }}>enter</span>
      </text>
    </box>
  )
}
