# Session Folders for OpenCode

A terminal plugin for OpenCode 2 that sorts your sessions into groups, across projects.

![Searching for a session, moving it into a group with Alt+G, and opening that group](docs/demo.gif)

## Install

Needs OpenCode 2.2.2 or newer. This is a terminal plugin, so it goes in `cli.json`, not `opencode.json`.

1. Clone this repository into your OpenCode config folder (on Windows, `~` is `%USERPROFILE%`):

   ```sh
   git clone https://github.com/ChessEmulator94/opencode-session-folders.git ~/.config/opencode/local-plugins/opencode-session-folders
   ```

2. Add it to the `plugins` array in `~/.config/opencode/cli.json`:

   ```jsonc
   {
     "plugins": ["./local-plugins/opencode-session-folders"]
   }
   ```

3. Restart OpenCode.

To disable the plugin, remove that line.

## Usage

Press **Ctrl+N** or run `/groups`, `/new`, or `/clear` in the OpenCode terminal to browse or search sessions across projects. The plugin replaces the built-in `/new` and `/clear`, and the command palette's **New session** action, so they all open the picker. In the picker, select **New session** to choose a group and name a chat, or run `/regroup` to move the chat you already have open. `/sessions` remains available as usual.

A new chat started from another chat keeps its agent, model and effort level.

The picker also opens once at startup when the terminal lands on the home screen. It doesn't open over an existing session, and **Esc** dismisses it without creating a chat.

Sessions are listed newest first, and groups are ordered by their most recently updated session, including **Ungrouped**. Empty groups appear last. Searching filters the list without changing the relative order of matching groups.

To delete a group (including an empty one), highlight its heading and press **Alt+D** or click **Delete group** in the footer. After confirmation, any sessions in that group move to **Ungrouped** without losing their chat history. **Ungrouped** itself cannot be deleted.

## Select several sessions

Highlight a session in the tree. Hold **Shift** and press **↑** or **↓** to extend the selection. Reverse direction to shrink it. Selection skips group headings and never includes sessions hidden by search or a collapsed group. Press **↑** or **↓** without Shift to clear the selection and move normally.

- **Alt+G** moves the selected sessions into the group you choose. Choose **Ungrouped** to remove their assignments instead.
- **Ctrl+D** opens a confirmation that shows how many sessions will be permanently deleted. For multiple sessions, **Cancel** is selected by default.
- **Ctrl+R** renames one session at a time.

**←/→** toggles the focused group, **Shift+←/→** collapses or expands all, and **Alt+T** toggles last-updated day headings inside each group. Group assignments and the date preference are saved locally; regrouping never changes a session’s worktree.

## macOS

The **Alt** shortcuts use the **Option** key. If they do nothing, set your terminal to treat Option as Alt/Meta. You can also click the actions in the footer.

## Development

`npm install`, then `npm test` and `npm run typecheck`. Tests need Node 22.18 or newer.

## License

[MIT](LICENSE)
