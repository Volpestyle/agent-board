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
- **Register fallback lead pane:** `board lead` records `$HC_TERMINAL_ID` in `~/.local/state/board/lead`.
- **Track active work:** `board track <key> <todo|doing|waiting|blocked|done> "<summary>" [--attach <file>]...`
  upserts a workstream card in `#work` / **My Work** (auto-captures Herdr pane, repo, branch, and
  ticket ID). Attach screenshots, videos, or logs via `--attach` whenever marking a card `waiting`
  for review so the user can inspect them inline.
- **Queue outward drafts for approval (tool-agnostic):**
  - `board queue issue <key> "<text>" [--action comment|issue|update|status_update] [--url <url>] [--attach <file>]...` (alias: `linear`)
  - `board queue pr "<title>" "<description>" [--branch <b>] [--target main] [--attach <file>]...` (alias: `mr`)
  - `board queue chat <channel> "<text>" [--thread <url>] [--mode post|copy] [--attach <file>]...` (alias: `slack`)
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

## Security invariants

- Never connect external sync (Slack/GitHub/Linear/etc.) to this local board.
- Never unblock your own task (`vb tasks unblock`). Unblocking is the user's explicit permission gate.
- `Approve` and `Cancel` in the UI carry `data-agent-confirm` and are refused for WebMCP agent calls.
