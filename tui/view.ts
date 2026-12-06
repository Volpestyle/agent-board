import {
	center,
	createMarkdown,
	Dialog,
	drawLines,
	type Frame,
	Input,
	type Line,
	Listbox,
	type Rect,
	scrollIntoView,
	type StyleInput,
	text,
	Textarea,
	truncate,
	widthOf,
	wrap,
} from 'tui'
import { ageOf, authorName, badgeIdOf, canonicalChannel, formatBytes, primaryLinkOf, stripSchemaBlocks, titleOf } from '../ui/src/format.ts'
import type { BoardMessage } from '../ui/src/types.ts'
import {
	activePane,
	type Board,
	blockedOf,
	effectiveAttachments,
	FILTERS,
	groupedItems,
	isEditableDraft,
	isWorkItem,
	type NavView,
	navItems,
	type Pane,
	routedPane,
	selectedOf,
	showsFilter,
	type State,
	viewTitle,
	visibleItems,
	workStatusOf,
} from './store.ts'

// Colors are the terminal's own palette, so the board follows its light or dark theme.
const DIM: StyleInput = { dim: true }
const BOLD: StyleInput = { bold: true }
const PLAIN: StyleInput = {}
const ACCENT: StyleInput = { fg: 4 }
const WARN: StyleInput = { fg: 3 }
const GOOD: StyleInput = { fg: 2 }
const BAD: StyleInput = { fg: 1 }
const BUSY: StyleInput = { fg: 5 }

const RAIL = 22
const VIEWS = 4

export function toneOf(status?: string): StyleInput {
	switch (status) {
		case 'blocked':
		case 'waiting':
		case 'warn':
		case 'warning':
			return WARN
		case 'ready':
			return ACCENT
		case 'claimed':
		case 'doing':
			return BUSY
		case 'completed':
		case 'done':
		case 'ok':
			return GOOD
		case 'failed':
		case 'alert':
		case 'error':
		case 'critical':
			return BAD
		default:
			return DIM
	}
}

export interface Layout {
	rail: Rect | null
	list: Rect | null
	detail: Rect | null
}

/** Three panes when there's room, two around the focus when there isn't, and one on a phone-width terminal. */
export function layoutOf(rect: Rect, focus: Pane): Layout {
	const y = 2
	const rows = Math.max(0, rect.rows - 4)
	const pane = (x: number, columns: number): Rect => ({ x, y, columns, rows })
	const cols = rect.columns
	if (cols >= 104) {
		const list = Math.max(36, Math.min(54, Math.round(cols * 0.34)))
		return { rail: pane(0, RAIL), list: pane(RAIL + 1, list), detail: pane(RAIL + list + 2, cols - RAIL - list - 2) }
	}
	if (cols >= 68) {
		if (focus === 'rail') return { rail: pane(0, RAIL), list: pane(RAIL + 1, cols - RAIL - 1), detail: null }
		const list = Math.max(30, Math.min(46, Math.round(cols * 0.42)))
		return { rail: null, list: pane(0, list), detail: pane(list + 1, cols - list - 1) }
	}
	return {
		rail: focus === 'rail' ? pane(0, cols) : null,
		list: focus === 'list' ? pane(0, cols) : null,
		detail: focus === 'detail' ? pane(0, cols) : null,
	}
}

/** What the last frame drew, for the keys and the mouse to act on. */
export interface Screen {
	layout: Layout
	detailRows: number
	detailTotal: number
}

interface Prop {
	k: string
	v: string
	href?: string
}

/** The facts under a title: the same ones the web UI's metadata strip shows. */
export function propsOf(state: State, m: BoardMessage): Prop[] {
	const d = m.blocks?.[0]?.data
	if (!d) return []
	const out: Prop[] = []
	const str = (key: string) => (typeof d[key] === 'string' && d[key] ? (d[key] as string) : '')
	const link = primaryLinkOf(m, state.issueUrlTemplate, state.repoUrls)
	const issueHref = canonicalChannel(m.channel) === 'outbox/issues' ? (link.url ?? link.ticketHref) : link.ticketHref
	const bare = (url: string) => url.replace(/^https?:\/\//i, '')
	if (str('ticket')) out.push({ k: 'Issue', v: str('ticket'), href: issueHref })
	if (link.mrRef) out.push({ k: 'Pull request', v: link.mrRef, href: link.mrHref })
	if (link.threadUrl) out.push({ k: 'Thread', v: bare(link.threadUrl), href: link.threadUrl })
	if (link.url && link.url !== issueHref && link.url !== link.mrHref && link.url !== link.threadUrl) {
		out.push({ k: 'Link', v: bare(link.url), href: link.url })
	}
	if (str('monitorId')) out.push({ k: 'Monitor', v: str('monitorId') })
	if (str('action')) out.push({ k: 'Action', v: str('action') })
	if (str('severity')) out.push({ k: 'Severity', v: str('severity') })
	if (str('verdict')) out.push({ k: 'Verdict', v: str('verdict') })
	if (str('repo')) out.push({ k: 'Repo', v: str('repo'), href: link.repoUrl })
	if (str('branch')) out.push({ k: 'Branch', v: `${str('branch')}${str('target') ? ` → ${str('target')}` : ''}` })
	if (str('headSha')) out.push({ k: 'Verified head', v: str('headSha').slice(0, 10) })
	if (str('channel')) out.push({ k: 'Channel', v: `#${str('channel')}` })
	if (str('mode')) out.push({ k: 'Mode', v: str('mode') })
	if (str('worktree')) out.push({ k: 'Worktree', v: str('worktree') })
	return out
}

/** Markdown without its first line, which is already shown as the title. */
function bodyOf(m: BoardMessage) {
	const lines = stripSchemaBlocks(m.text).split('\n')
	const first = lines.findIndex((l) => l.trim())
	if (first >= 0) lines.splice(0, first + 1)
	// A pull request draft opens with facts the list above it already shows.
	while (lines.length && (!lines[0].trim() || /^- \*\*(Branch|Verified HEAD|Worktree):\*\*/.test(lines[0]))) lines.shift()
	return lines.join('\n').trim()
}

/** A title without the ticket it starts with, where the row already shows the ticket. */
function rowTitleOf(m: BoardMessage) {
	const title = titleOf(m)
	const badge = badgeIdOf(m)
	return title.startsWith(`${badge}:`) ? title.slice(badge.length + 1).trim() || title : title
}

interface Hint {
	key: string
	label: string
}

function hintsOf(state: State): Hint[] {
	if (state.mode === 'search') return [{ key: 'enter', label: 'keep' }, { key: 'esc', label: 'clear' }, { key: '↑↓', label: 'move' }]
	if (state.mode === 'reply') return [{ key: 'enter', label: 'send' }, { key: 'shift+enter', label: 'new line' }, { key: 'esc', label: 'close' }]
	if (state.mode === 'edit') return [{ key: 'ctrl+s', label: 'save draft' }, { key: 'esc', label: 'discard' }]
	const m = selectedOf(state)
	const out: Hint[] = []
	if (m?.task?.state === 'blocked') {
		out.push({ key: 'a', label: 'approve' })
		if (isEditableDraft(m)) out.push({ key: 'e', label: 'edit' })
		out.push({ key: 'x', label: 'cancel' })
	}
	if (m && isWorkItem(m)) out.push(workStatusOf(m) === 'done' ? { key: 'u', label: 'reopen' } : { key: 'd', label: 'done' })
	if (m?.task?.state === 'failed') out.push({ key: 'u', label: 'reopen' })
	if (m) out.push({ key: 'r', label: 'reply' }, { key: 'o', label: 'open' })
	if (showsFilter(state.view)) out.push({ key: 'f', label: 'filter' })
	out.push({ key: '/', label: 'search' }, { key: '?', label: 'keys' }, { key: 'q', label: 'quit' })
	return out
}

export const HELP: Array<[string, string]> = [
	['j k  ↑ ↓', 'Move in the focused pane'],
	['h l  ← →', 'Change pane'],
	['enter', 'Go into the list or the item'],
	['g  G', 'First or last'],
	['space  b', 'Page the item down or up'],
	['/', 'Search the list'],
	['f', 'Change the status filter'],
	['a', 'Approve the draft'],
	['e', 'Edit the draft'],
	['x', 'Cancel the draft'],
	['r', 'Reply in the thread'],
	['d  u', 'Mark work done, or reopen'],
	['o', 'Open a link or a file'],
	['p', "Go to the agent's pane"],
	['y', 'Copy the text'],
	['+', 'Thumbs up'],
	['D', 'Delete the item'],
	['C', 'Clear every queued draft'],
	['R', 'Refresh'],
	['q', 'Quit'],
]

export function createView(board: Board) {
	const { state } = board
	const screen: Screen = { layout: { rail: null, list: null, detail: null }, detailRows: 0, detailTotal: 0 }
	let markdown: ReturnType<typeof createMarkdown> | null = null
	let markdownFor: Frame['styles'] | null = null

	function view(frame: Frame) {
		if (markdownFor !== frame.styles) {
			markdown = createMarkdown(frame.styles, frame.theme)
			markdownFor = frame.styles
		}
		const layout = layoutOf(frame.rect, activePane(state))
		screen.layout = layout
		drawHeader(frame)
		// The text fields come first, so whichever is drawn has the keys.
		if (layout.list) drawList(frame, layout.list)
		if (layout.detail) drawDetail(frame, layout.detail)
		if (layout.rail) drawRail(frame, layout.rail)
		for (const pane of [layout.list, layout.detail]) {
			if (!pane || pane.x === 0) continue
			for (let row = 0; row < pane.rows; row++) text(frame, pane.x - 1, pane.y + row, '│', DIM)
		}
		drawFooter(frame)
		drawConfirm(frame)
		drawOpen(frame)
		drawHelp(frame)
	}

	function drawHeader(frame: Frame) {
		const conn = state.conn
		const tone = conn === 'live' ? GOOD : conn === 'offline' ? BAD : WARN
		let x = text(frame, 1, 0, 'board', BOLD)
		x = text(frame, x + 2, 0, '●', tone)
		text(frame, x + 1, 0, conn, DIM)
		const waiting = blockedOf(state).length
		const label = waiting ? `${waiting} awaiting approval` : state.loaded ? 'Nothing awaiting approval' : ''
		text(frame, frame.rect.columns - widthOf(label) - 1, 0, label, waiting ? WARN : DIM)
	}

	function drawRail(frame: Frame, rect: Rect) {
		const nav = navItems(state)
		const focused = activePane(state) === 'rail'
		const end = rect.y + rect.rows
		Listbox.Root(
			frame,
			{
				id: 'views',
				label: 'Views',
				items: nav.map((n) => ({ value: n.view, label: n.label })),
				value: state.view,
				highlighted: state.view,
				onValueChange: (value, details) => {
					if (details.source === 'mouse') state.focus = 'rail'
					board.setView(value as NavView)
				},
			},
			(root) => {
				let y = rect.y
				nav.forEach((item, index) => {
					if (index === VIEWS) {
						if (y + 1 < end) text(frame, rect.x + 2, y + 1, 'Channels', DIM, rect)
						y += 2
					}
					if (y >= end) return
					const row = y
					Listbox.Item(
						root,
						{ x: rect.x, y: row, columns: rect.columns, rows: 1 },
						() => {
							const on = item.view === state.view
							if (on) text(frame, rect.x, row, '▎', focused ? ACCENT : DIM)
							const count = item.count ? String(item.count) : ''
							const room = rect.columns - 3 - (count ? count.length + 1 : 0)
							text(frame, rect.x + 2, row, truncate(item.label, room), on ? BOLD : PLAIN)
							if (count) text(frame, rect.x + rect.columns - count.length - 1, row, count, item.hot ? WARN : DIM)
						},
						{ value: item.view, label: item.label },
					)
					y++
				})
			},
		)
	}

	function drawList(frame: Frame, rect: Rect) {
		const x = rect.x + 1
		const right = rect.x + rect.columns - 1
		const visible = visibleItems(state)
		const focused = activePane(state) === 'list'
		const titleEnd = text(frame, x + 1, rect.y, viewTitle(state.view), focused ? BOLD : PLAIN)
		text(frame, titleEnd + 1, rect.y, String(visible.length), DIM)
		if (showsFilter(state.view)) {
			let at = right - FILTERS.reduce((n, f) => n + f.length + 2, 0) + 2
			for (const f of FILTERS) {
				const label = f[0].toUpperCase() + f.slice(1)
				if (at > titleEnd + 4) text(frame, at, rect.y, label, f === state.filter ? { bold: true, underline: true } : DIM)
				at += f.length + 2
			}
		}

		const searchY = rect.y + 1
		if (state.mode === 'search') {
			text(frame, x + 1, searchY, '/', ACCENT)
			Input.Root(
				frame,
				{
					id: 'search',
					label: 'Search',
					value: state.search,
					placeholder: 'ticket, channel or text',
					onValueChange: (value) => board.setSearch(value),
					onSubmit: () => {
						state.mode = 'normal'
					},
				},
				(root) => Input.Field(root, { x: x + 3, y: searchY, columns: Math.max(1, right - x - 3), rows: 1 }),
			)
		} else if (state.search) {
			text(frame, x + 1, searchY, '/', DIM)
			text(frame, x + 3, searchY, truncate(state.search, Math.max(1, right - x - 3)))
		}

		const area: Rect = { x: rect.x, y: rect.y + 2, columns: rect.columns, rows: Math.max(0, rect.rows - 2) }
		if (!visible.length) {
			const inbox = state.view === 'inbox' && !state.search
			const offline = state.conn === 'offline'
			text(frame, x + 1, area.y, !state.loaded ? (offline ? "Can't reach the board" : 'Connecting to the board') : inbox ? 'Inbox clear' : 'No matching items', BOLD, rect)
			const hint = !state.loaded
				? offline ? 'Start its UI server: npm run server' : ''
				: inbox ? 'No drafts are waiting for your approval.' : 'Try another filter, or clear the search.'
			text(frame, x + 1, area.y + 1, truncate(hint, rect.columns - 3), DIM, rect)
			return
		}

		// One row for a group's label, two for each item, and a blank row between groups.
		interface Row {
			group?: { label: string; count: number }
			item?: BoardMessage
			second?: boolean
		}
		const rows: Row[] = []
		let selectedRow = 0
		let selectedLeads = false
		for (const group of groupedItems(state)) {
			if (rows.length) rows.push({})
			rows.push({ group: { label: group.label, count: group.items.length } })
			group.items.forEach((m, index) => {
				if (m.id === state.selectedId) {
					selectedRow = rows.length
					selectedLeads = index === 0
				}
				rows.push({ item: m }, { item: m, second: true })
			})
		}
		let offset = scrollIntoView(state.listOffset, selectedRow + 1, area.rows, rows.length)
		offset = scrollIntoView(offset, selectedRow - (selectedLeads ? 1 : 0), area.rows, rows.length)
		state.listOffset = offset
		const badgeColumns = Math.min(12, Math.max(...visible.map((m) => widthOf(badgeIdOf(m)))))

		Listbox.Root(
			frame,
			{
				id: 'items',
				label: 'Items',
				items: visible.map((m) => ({ value: m.id, label: `${badgeIdOf(m)} ${titleOf(m)}` })),
				value: state.selectedId ?? '',
				highlighted: state.selectedId ?? '',
				onValueChange: (value, details) => {
					if (details.source === 'mouse') state.focus = 'list'
					board.select(value)
				},
			},
			(root) => {
				for (let line = 0; line < area.rows && offset + line < rows.length; line++) {
					const row = rows[offset + line]
					const y = area.y + line
					if (row.group) {
						text(frame, x + 1, y, row.group.label, DIM, rect)
						continue
					}
					const m = row.item
					if (!m || row.second) continue
					const both = line + 1 < area.rows
					Listbox.Item(
						root,
						{ x: rect.x, y, columns: rect.columns, rows: both ? 2 : 1 },
						() => drawItem(frame, rect, y, m, badgeColumns, focused, both),
						{ value: m.id, label: titleOf(m) },
					)
				}
				// An item cut in half by the top edge still shows its second row.
				const top = rows[offset]
				if (top?.item && top.second) drawItemMeta(frame, rect, area.y, top.item, top.item.id === state.selectedId, focused)
			},
		)
	}

	function drawItem(frame: Frame, rect: Rect, y: number, m: BoardMessage, badgeColumns: number, focused: boolean, both: boolean) {
		const on = m.id === state.selectedId
		const x = rect.x + 1
		const right = rect.x + rect.columns - 1
		if (on) text(frame, x, y, '▎', focused ? ACCENT : DIM)
		const status = m.task?.state ?? m.labels?.status ?? m.labels?.severity ?? ''
		text(frame, x + 1, y, '●', toneOf(status))
		text(frame, x + 3, y, truncate(badgeIdOf(m), badgeColumns), DIM)
		const age = ageOf(m.createdAt)
		const titleX = x + 3 + badgeColumns + 2
		const room = right - titleX - age.length - 1
		if (room > 0) text(frame, titleX, y, truncate(rowTitleOf(m), room), on ? BOLD : PLAIN)
		text(frame, right - age.length, y, age, DIM)
		if (both) drawItemMeta(frame, rect, y + 1, m, on, focused)
	}

	function drawItemMeta(frame: Frame, rect: Rect, y: number, m: BoardMessage, on: boolean, focused: boolean) {
		const x = rect.x + 1
		if (on) text(frame, x, y, '▎', focused ? ACCENT : DIM)
		const configured = m.blocks?.[0]?.data?.attachments
		const files = Array.isArray(configured) ? configured.length : (m.attachments?.length ?? 0)
		const parts = [`#${canonicalChannel(m.channel)}`, m.by?.profile ?? m.author?.name ?? 'you']
		if (files) parts.push(`${files} file${files > 1 ? 's' : ''}`)
		text(frame, x + 3, y, truncate(parts.join(' · '), rect.columns - 5), DIM)
	}

	function drawDetail(frame: Frame, rect: Rect) {
		const x = rect.x + 2
		const columns = Math.max(10, rect.columns - 4)
		const m = selectedOf(state)
		const focused = activePane(state) === 'detail'
		if (!m) {
			screen.detailRows = 0
			screen.detailTotal = 0
			if (state.loaded) {
				text(frame, x, rect.y, 'Nothing selected', BOLD, rect)
				text(frame, x, rect.y + 1, truncate('Pick an item from the list.', columns), DIM, rect)
			}
			return
		}
		const style = (input: StyleInput) => frame.styles.style(input)
		const replies = state.replies.get(m.id) ?? []
		const link = primaryLinkOf(m, state.issueUrlTemplate, state.repoUrls)
		const pane = routedPane(state, m)

		// The line that stays put: where the item is, what state it's in, and who has it.
		const status = m.task?.state ?? (isWorkItem(m) ? workStatusOf(m) : undefined)
		let at = text(frame, x, rect.y, `#${canonicalChannel(m.channel)}`, focused ? BOLD : PLAIN, rect)
		at = text(frame, at, rect.y, '  ', PLAIN, rect)
		at = text(frame, at, rect.y, badgeIdOf(m), DIM, rect)
		if (status) at = text(frame, at + 2, rect.y, status, toneOf(status), rect)
		if (pane.own) {
			const label = pane.fallback ? `${pane.own} → ${pane.routed}` : pane.own
			const note = pane.working ? 'working' : pane.routed ? (pane.info?.app ?? 'live') : 'closed'
			const width = widthOf(label) + widthOf(note) + 5
			const px = rect.x + rect.columns - width - 1
			if (px > at + 2) {
				const end = text(frame, px, rect.y, '●', pane.working ? BUSY : pane.routed ? GOOD : DIM)
				text(frame, end + 1, rect.y, `${label} · ${note}`, DIM)
			}
		}

		let bottom = rect.y + rect.rows
		if (state.mode === 'reply') {
			Textarea.Root(
				frame,
				{
					id: 'reply',
					label: 'Reply',
					value: state.replyDraft,
					placeholder: 'Reply in the thread',
					onValueChange: (value) => {
						state.replyDraft = value
					},
					onSubmit: () => board.sendReply(),
				},
				(root) => {
					const rows = Math.max(1, Math.min(6, root.api.rows(columns - 2)))
					bottom -= rows + 1
					text(frame, x, bottom, '─'.repeat(columns), DIM)
					text(frame, x, bottom + 1, '❯', ACCENT)
					Textarea.Field(root, { x: x + 2, y: bottom + 1, columns: columns - 2, rows })
				},
			)
		} else if (state.replyDraft.trim()) {
			bottom -= 1
			text(frame, x, bottom, truncate(`Unsent reply: ${state.replyDraft.trim().replace(/\s+/g, ' ')}`, columns), DIM)
		}

		const area: Rect = { x, y: rect.y + 2, columns, rows: Math.max(0, bottom - rect.y - 2) }
		if (state.mode === 'edit') {
			screen.detailRows = area.rows
			screen.detailTotal = 0
			text(frame, x, area.y, 'Editing the draft', WARN)
			Textarea.Root(
				frame,
				{
					id: 'draft',
					label: 'Draft',
					value: state.editDraft,
					submitShortcut: 'mod+enter',
					onValueChange: (value) => {
						state.editDraft = value
					},
					onSubmit: () => board.saveEdit(),
				},
				(root) => Textarea.Field(root, { x, y: area.y + 2, columns, rows: Math.max(1, area.rows - 2) }),
			)
			return
		}

		const lines: Line[] = []
		const plain = style(PLAIN)
		const dim = style(DIM)
		const bold = style(BOLD)
		const add = (value: string, id: number, indent = '') => {
			for (const row of wrap(value, Math.max(1, columns - indent.length))) lines.push([{ text: indent + row, style: id }])
		}
		const blank = () => lines.push([])

		add(titleOf(m), style(link.titleHref ? { bold: true, link: link.titleHref } : BOLD))
		add(`${authorName(m)} · ${ageOf(m.createdAt)} ago${m.editedAt ? ' · edited' : ''} · #${m.id}`, dim)

		const task = m.task
		if (task?.state === 'blocked' && task.blocked?.reason) {
			blank()
			add(`Awaiting your approval: ${task.blocked.reason}`, style(WARN))
		} else if (task?.state === 'completed' && task.result) {
			blank()
			add(`Completed: ${task.result}`, style(GOOD))
		} else if (task?.state === 'failed' && task.reason) {
			blank()
			add(`Failed: ${task.reason}`, style(BAD))
		}

		const props = propsOf(state, m)
		if (props.length) {
			blank()
			const keyColumns = Math.max(...props.map((p) => p.k.length)) + 2
			for (const p of props) {
				lines.push([
					{ text: p.k.padEnd(keyColumns), style: dim },
					{ text: truncate(p.v, Math.max(1, columns - keyColumns)), style: p.href ? style({ fg: 4, link: p.href }) : plain },
				])
			}
		}

		const body = bodyOf(m)
		if (body && markdown) {
			blank()
			lines.push(...markdown.lines(body, columns))
		}

		const files = effectiveAttachments(m, replies)
		if (files.length) {
			blank()
			add(files.length === 1 ? 'File' : `Files · ${files.length}`, dim)
			for (const a of files) {
				lines.push([
					{ text: truncate(a.name, Math.max(1, columns - 12)), style: plain },
					{ text: `  ${formatBytes(a.size)}`, style: dim },
				])
			}
		}

		if (replies.length) {
			blank()
			add(`Thread · ${replies.length}`, dim)
			for (const r of replies) {
				blank()
				lines.push([
					{ text: authorName(r), style: bold },
					{ text: `  ${ageOf(r.createdAt)} ago`, style: dim },
				])
				const reply = stripSchemaBlocks(r.text)
				if (reply && markdown) lines.push(...markdown.lines(reply, columns))
				for (const a of r.attachments ?? []) {
					lines.push([
						{ text: truncate(a.name, Math.max(1, columns - 12)), style: plain },
						{ text: `  ${formatBytes(a.size)}`, style: dim },
					])
				}
			}
		}

		if (pane.routed && (pane.working || state.pendingDelivery.has(m.id))) {
			blank()
			const where = pane.info?.where ? ` (${pane.info.where})` : ''
			add(
				pane.working
					? `${pane.info?.app ?? 'Agent'} is working in ${pane.routed}${where}`
					: `Sent to ${pane.routed}${where}, waiting for the agent`,
				style(BUSY),
			)
		}

		const max = Math.max(0, lines.length - area.rows)
		state.detailOffset = Math.max(0, Math.min(max, state.detailOffset))
		screen.detailRows = area.rows
		screen.detailTotal = lines.length
		drawLines(frame, area, lines, state.detailOffset)
		if (max > 0 && area.rows > 0) {
			const thumb = Math.max(1, Math.round((area.rows * area.rows) / lines.length))
			const start = Math.round(((area.rows - thumb) * state.detailOffset) / max)
			for (let row = 0; row < thumb; row++) text(frame, rect.x + rect.columns - 1, area.y + start + row, '▕', DIM)
		}
	}

	function drawFooter(frame: Frame) {
		const y = frame.rect.rows - 1
		const columns = frame.rect.columns
		const toast = state.toast
		const toastColumns = toast ? Math.min(widthOf(toast.text), columns - 2) : 0
		const room = columns - 2 - (toast ? toastColumns + 3 : 0)
		let x = 1
		for (const hint of hintsOf(state)) {
			const width = widthOf(hint.key) + 1 + widthOf(hint.label)
			if (x + width > room) break
			x = text(frame, x, y, hint.key, BOLD)
			x = text(frame, x + 1, y, hint.label, DIM) + 3
		}
		if (toast) text(frame, columns - toastColumns - 1, y, truncate(toast.text, toastColumns), toast.err ? BAD : GOOD)
	}

	function drawConfirm(frame: Frame) {
		const ask = state.confirm
		Dialog.Root(
			frame,
			{
				id: 'confirm',
				label: 'Confirm',
				open: ask !== null,
				title: ask?.title ?? '',
				onOpenChange: (open) => {
					if (!open) state.confirm = null
				},
			},
			(root) => {
				if (!ask) return
				const columns = Math.min(64, frame.rect.columns - 4)
				const body = wrap(ask.body, columns - 4)
				Dialog.Content(root, center(frame.rect, columns, body.length + 5), (content) => {
					const inner = content.rect
					body.forEach((row, index) => text(frame, inner.x + 1, inner.y + index, row))
					Listbox.Root(
						frame,
						{
							id: 'confirm-choice',
							label: 'Confirm choice',
							items: [
								{ value: 'no', label: 'Keep' },
								{ value: 'yes', label: ask.action },
							],
							defaultHighlighted: 'no',
							onValueChange: (value) => {
								if (value === 'yes') board.confirm()
								else state.confirm = null
							},
						},
						(list) => Listbox.Content(list, { x: inner.x, y: inner.y + body.length + 1, columns: inner.columns, rows: 2 }),
					)
				})
			},
		)
	}

	function drawOpen(frame: Frame) {
		const targets = state.openTargets
		Dialog.Root(
			frame,
			{
				id: 'open',
				label: 'Open',
				open: targets !== null,
				title: 'Open',
				onOpenChange: (open) => {
					if (!open) state.openTargets = null
				},
			},
			(root) => {
				if (!targets) return
				const columns = Math.min(60, frame.rect.columns - 4)
				const rows = Math.min(targets.length, Math.max(1, frame.rect.rows - 6))
				Dialog.Content(root, center(frame.rect, columns, rows + 2), (content) => {
					Listbox.Root(
						frame,
						{
							id: 'open-target',
							label: 'Open target',
							items: targets.map((t) => ({ value: t.url, label: t.label })),
							onValueChange: (value) => board.open(value),
						},
						(list) => Listbox.Content(list, { ...content.rect, rows }),
					)
				})
			},
		)
	}

	function drawHelp(frame: Frame) {
		Dialog.Root(
			frame,
			{
				id: 'help',
				label: 'Keys',
				open: state.help,
				title: 'Keys',
				onOpenChange: (open) => {
					state.help = open
				},
			},
			(root) => {
				if (!state.help) return
				const rows = Math.min(HELP.length, Math.max(1, frame.rect.rows - 4))
				Dialog.Content(root, center(frame.rect, Math.min(46, frame.rect.columns - 2), rows + 2), (content) => {
					const inner = content.rect
					for (let index = 0; index < rows; index++) {
						const [key, label] = HELP[index]
						text(frame, inner.x + 1, inner.y + index, key, BOLD, inner)
						text(frame, inner.x + 12, inner.y + index, label, DIM, inner)
					}
				})
			},
		)
	}

	return { view, screen }
}
