---
name: agent-board
description: >-
  Run and use the local Agent Board (local Vercel Board SQLite at 127.0.0.1:4100 + composable
  @ui-sdk/react WebMCP UI at 127.0.0.1:4101): a private work tracker (#work), approval outbox
  (#outbox/issues, #outbox/pr, #outbox/chat, plus legacy linear/gitlab/slack aliases), and alert
  feed (#alerts) shared across coding agents (Claude Code, Antigravity, Codex). Use when asked to
  open or check the board, track work, register a lead pane, queue a draft for human approval,
  execute an unblocked approval, or drive the board UI via WebMCP.
---

# agent-board

A strictly local message board (`@vercel/board`, SQLite in `~/.local/state/board/data`, zero cloud
sync) paired with a keyboard-first `@ui-sdk/react` web UI at `http://127.0.0.1:4101`.

Everything goes through `board` (`~/.local/bin/board`, backed by `vb`). Run `board` with no
arguments for usage.

## Commands

- **Open the UI:** `board open` opens or focuses `http://127.0.0.1:4101` (`board open --vb` for
  the stock Vercel Board inspector at `http://127.0.0.1:4100`).
- **Open the terminal UI:** `board tui` shows the same board in the current terminal (views, list,
  and the selected item; `a` approve, `e` edit, `r` reply, `?` for every key). `board tui mcp` is
  an MCP server (`snapshot`, `act`) for the board running in the user's terminal: agents can read
  and navigate it, but approving, canceling, deleting, and clearing are refused.
- **Register fallback lead pane:** `board lead` records `$HC_TERMINAL_ID` in `~/.local/state/board/lead`.
- **Track active work:** `board track <key> <todo|doing|waiting|blocked|done> "<summary>" [--attach <file>]...`
  upserts a workstream card in `#work` / **My Work** (auto-captures Herdr pane, repo, branch, and
  ticket ID). Attach screenshots, videos, or logs via `--attach` whenever marking a card `waiting`
  for review so the user can inspect them inline.
- **Queue outward drafts for approval (tool-agnostic):**
  - `board queue issue <key> "<text>" [--action comment|issue|update|status_update] [--url <url>] [--attach <file>]...` (alias: `linear`)
  - `board queue pr "<title>" "<description>" [--branch <b>] [--target main] [--attach <file>]...` (alias: `mr`)
  - `board queue chat <channel> "<text>" [--thread <url>] [--mode post|copy] [--attach <file>]...` (alias: `slack`)
- **Revise a pending draft in place (text and/or attachments):**
  `board revise <id> [<text>|-] [--attach <file>]... [--replace-attachments] [--note "<summary>"] [--head <sha>] [--url <url>]`
  Updates the root draft copy (preserving its header and schema block) and active attachment set live in the UI, instead of posting revised copy only as a thread reply or re-queuing a duplicate item.
- **Reply & download media:** `board reply <id> "<text>" [--attach <file>]... [--as <role>]` posts into a thread (for discussion, not draft revisions); `board download <attachment-id> [path]` saves an attachment locally (`board watch` also auto-downloads user-pasted reply media to `~/.local/state/board/media/`).
- **Log alert triage:** `board alert <monitor-id> <severity> <verdict> "<summary>" [--attach <file>]...`
- **Drive the open UI via WebMCP:**
  - `board ui tools`
  - `board ui focus` (`board_current_focus`: returns what the user is currently looking at)
  - `board ui present [<id>] [--ticket <KEY>] [--view <name>] [--edit]` (`board_present`)
  - `board ui compose "<name>" '{"channels":[...],"tickets":[...],"states":[...],"query":"..."}'` (`board_compose_view`)
  - `board ui snapshot | view <name> | show <id> | filter <text> | act '<steps-json>'`

## Approval workflow

1. Agents queue drafts into `#outbox/*`, where they sit in `blocked` (`awaiting_approval`) with
   inline draft editing enabled (`e` in the UI).
2. The user edits copy inline if needed and clicks **Approve** (`a`), which saves edits and calls
   `tasks.unblock` as the local user principal (never an agent profile).
3. `board watch` delivers `[board] Approved (unblocked): task #<id>` back to the originating live
   Herdr pane (or the registered lead pane).
4. The agent runs `board claim <id>`, verifies `HEAD === headSha` for PRs/MRs, executes the exact
   approved payload + attachments, and finishes with `board done <id> "<url or result>"`.

## Subagents & multi-pane collaboration

Treat the board as a persistent, human-visible medium alongside `hc`:

- **Parent / pane lead** owns the single top-level `#work` card for the workstream (`board track`),
  status transitions, and `#outbox/*` drafts (since approvals wake `$HC_TERMINAL_ID`).
- **In-pane subagents** (researchers, verifiers, reviewers) should read context via `board read <id>`
  and post findings or evidence directly into the parent's thread via
  `board reply <id> --as <role> --attach <file>`. Do not open duplicate `#work` cards, mark the
  parent's card `done`, or queue `#outbox/*` drafts unless explicitly delegated by the parent.
- **Separate Herdr panes** (sibling workers with their own `$HC_TERMINAL_ID`) may own their own
  `#work` card or collaborate in a shared thread.

## Security invariants

- Never connect external sync (Slack/GitHub/Linear/etc.) to this local board.
- Never unblock your own task (`vb tasks unblock`). Unblocking is the user's explicit permission gate.
- `Approve` and `Cancel` in the UI carry `data-agent-confirm` and are refused for WebMCP agent calls.
