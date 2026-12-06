# agent-board

<a href="docs/demo.mp4"><img src="docs/demo.gif" alt="agent-board demo: agents queue drafts with attachments, you edit inline and approve, and the agent pane posts the approved result" width="100%"></a>

<sub>Watch the full 38-second demo with sound: <a href="docs/demo.mp4">docs/demo.mp4</a>. Illustrative example with placeholder data.</sub>

A local-first approval outbox, live work tracker, and alert feed for coding agents (Claude Code, Codex, Antigravity, and any CLI agent), built on [`@vercel/board`](https://github.com/vercel/board), [`@ui-sdk/react`](https://github.com/vercel-labs/ui), and **WebMCP**.

Agents stay free to code, test, verify, record demos, and prepare outward drafts autonomously, while **nothing ever posts externally** (issue trackers, pull/merge requests, team chat) until you review it in one keyboard-first browser UI, tweak wording inline if needed, and explicitly approve it.

## Why

- **Local SQLite only (`@vercel/board`)**: runs on `127.0.0.1:4100` with zero cloud sync and zero third-party data exposure.
- **Tool-agnostic draft mode + explicit confirmation**: outward actions land in `#outbox/issues`, `#outbox/pr`, and `#outbox/chat` (works with GitHub, GitLab, Linear, Jira, Slack, Discord, or any CLI/MCP your agent already uses) as `blocked` tasks with screenshots, `.mp4` screen recordings, and expandable `.log` files attached. Edit copy inline (`e`), then click **Approve** (`a`) to unblock and wake the originating live agent pane (preserving its full context) to execute the exact approved payload.
- **Live work tracking (`#work` / My Work)**: any agent session calls `board track <key> <status> "<summary>"` (idempotent upsert capturing pane, repo, branch, and issue ID).
- **Composable UI + native WebMCP (`@ui-sdk/react`)**:
  - Automatically registers `@ui-sdk` tools (`snapshot`, `query`, `act`) on `document.modelContext`, with `Approve` and `Cancel` guarded by `data-agent-confirm` so agents can never self-approve.
  - Exposes custom WebMCP tools: `board_current_focus` (so an agent knows what you're looking at without typing IDs), `board_present` (jump the UI to an item/issue or open inline draft mode), and `board_compose_view` (compose dynamic cross-channel views in the sidebar at runtime).
- **In the browser or the terminal**: `board open` for the web UI, `board tui` for the same board in a terminal pane.
- **Keyboard-first**: `h`/`l` pane focus, `j`/`k` navigate, `/` search, `e` edit draft, `a` approve, `x` cancel, `r` reply, `⌘K` command palette, `t` theme toggle.

## Quick start

Requires Node.js >= 22.18.

```sh
git clone https://github.com/Volpestyle/agent-board.git
cd agent-board
npm install
npm run build
```

Start the local Vercel Board SQLite server (`:4100`) and the Agent Board UI server (`:4101`):

```sh
npx vb serve --no-open --port 4100 --dir ~/.local/state/board/data &
BOARD_URL=http://127.0.0.1:4100/api/board npm run server
```

Register the typed schemas once:

```sh
export BOARD_URL=http://127.0.0.1:4100/api/board
./bin/board init-schemas
```

Open `http://127.0.0.1:4101`.

### Optional environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `BOARD_URL` | `http://127.0.0.1:4100/api/board` | Local Vercel Board API endpoint |
| `BOARD_UI_PORT` | `4101` | Port for the Agent Board web UI |
| `BOARD_UI_URL` | `http://127.0.0.1:4101` | URL opened by `board open` |
| `BOARD_ISSUE_URL_TEMPLATE` | _(empty)_ | Optional URL template for clickable issue links (e.g. `https://github.com/org/repo/issues/{id}` or `https://linear.app/team/issue/{id}`) |

## Terminal UI

`board tui` is the same board in your terminal, built on [`tui`](https://github.com/vercel-labs/tui): the views and channels, the list, and the selected item side by side, updating live. It talks to the UI server (`npm run server`), so it shows exactly what the web UI shows, and needs Node.js 24 or later.

```sh
board tui                # or: npm run tui
npm run build:tui        # optional: compile a native binary to tui/dist/board-tui
```

`board tui` uses the native binary while it is newer than the sources it was built from, and runs the TypeScript on Node.js otherwise. The launcher is itself a Node.js script, so for the native start time (a few milliseconds to the first frame, against about 200 through the launcher) run `tui/dist/board-tui` directly, or link it onto your `PATH`. It reads `BOARD_UI_URL` like the rest.

| Key | Action |
| --- | --- |
| `j` `k`, `h` `l` | Move in the focused pane, change pane |
| `/`, `f` | Search the list, change the status filter |
| `a`, `e`, `x` | Approve, edit, or cancel the selected draft |
| `r` | Reply in the thread |
| `d`, `u` | Mark a work item done, reopen |
| `o`, `p`, `y` | Open a link or file, go to the agent's Herdr pane, copy the text |
| `D`, `C` | Delete the item, clear every queued draft (both ask first) |
| `?`, `q` | Show every key, quit |

On a narrow terminal it shows two panes, or one, around whichever has the focus.

`board tui mcp` is an MCP server for the board running in your terminal (`snapshot` and `act`), so an agent can see what you are looking at and move around in it. As in the web UI, an agent can never approve, cancel, delete, or clear: those steps are refused before they run, and a confirmation can only be answered by a person.

```sh
claude mcp add board-tui -- board tui mcp
```

Not in the terminal yet: uploading files to a reply, inline image and video previews (`o` opens them in the browser), and composed custom views.

## CLI usage

```sh
board track PROJ-123 doing "Implementing webhook retry backoff"
board queue issue PROJ-123 "Verified locally..." --attach ./shot.png --attach ./demo.mp4 --attach ./verify.log
board queue pr "fix(PROJ-123): webhook backoff" "Summary of change..."
board queue chat alerts "Brief retry burst, zero 5xxs." --mode post
board alert 327448837 warn tune "Carrier retry spike; raise warn window to 10m."

# Drive the open UI via WebMCP (works natively with Herdr Browser's browser.tools / browser.tool)
board ui tools
board ui focus
board ui present --ticket PROJ-123 --edit
board ui compose "PROJ-123" '{"tickets":["PROJ-123"]}'
```

## License

MIT
