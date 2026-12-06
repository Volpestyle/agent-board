import { authorName, badgeIdOf, canonicalChannel, mergeWithSchemaBlocks, primaryLinkOf, stripSchemaBlocks, titleOf } from '../ui/src/format.ts'
import type { BoardAttachment, BoardEvent, BoardMessage, PaneInfo, SnapshotResponse, ThreadResponse, ThreadSummary } from '../ui/src/types.ts'

export type NavView = 'inbox' | 'work' | 'tasks' | 'activity' | `ch:${string}`
export type FilterMode = 'open' | 'blocked' | 'done' | 'all'
export type Pane = 'rail' | 'list' | 'detail'
export type Mode = 'normal' | 'search' | 'reply' | 'edit'

export const FILTERS: FilterMode[] = ['open', 'blocked', 'done', 'all']
export const DEFAULT_CHANNELS = ['work', 'alerts', 'outbox/issues', 'outbox/pr', 'outbox/chat']

export interface Confirm {
	kind: 'delete' | 'clear'
	ids: string[]
	title: string
	body: string
	action: string
}

export interface OpenTarget {
	label: string
	url: string
}

export interface Group {
	label: string
	items: BoardMessage[]
}

export interface NavItem {
	view: NavView
	label: string
	count: number
	hot: boolean
}

export interface State {
	messages: Map<string, BoardMessage>
	replies: Map<string, BoardMessage[]>
	channels: string[]
	panes: Record<string, PaneInfo>
	leadPane: string | null
	repoUrls: Record<string, string>
	issueUrlTemplate: string
	cursor: string | null
	conn: 'connecting' | 'live' | 'retrying' | 'offline'
	loaded: boolean
	view: NavView
	filter: FilterMode
	search: string
	selectedId: string | null
	focus: Pane
	mode: Mode
	replyDraft: string
	editDraft: string
	detailOffset: number
	listOffset: number
	confirm: Confirm | null
	openTargets: OpenTarget[] | null
	help: boolean
	toast: { text: string; err: boolean } | null
	pendingDelivery: Map<string, number>
	/** Bumped whenever board data changes, so derived lists are worked out once per change. */
	rev: number
}

export interface BoardApi {
	snapshot: () => Promise<SnapshotResponse>
	thread: (id: string) => Promise<ThreadResponse>
	unblock: (id: string) => Promise<{ message: BoardMessage }>
	cancel: (id: string, reason?: string) => Promise<{ message: BoardMessage }>
	reopen: (id: string) => Promise<{ message: BoardMessage }>
	reply: (id: string, text: string) => Promise<{ message: BoardMessage }>
	edit: (id: string, text: string) => Promise<{ message: BoardMessage }>
	delete: (id: string) => Promise<{ ok: true }>
	clearQueued: (ids: string[]) => Promise<{ cleared: string[]; failed: Array<{ id: string; error: string }> }>
	setWorkStatus: (id: string, status: string) => Promise<{ message: BoardMessage }>
	react: (id: string, emoji: string, remove: boolean) => Promise<{ ok: true }>
	focusPane: (id: string) => Promise<{ ok: true }>
	attachmentUrl: (id: string) => string
	stream: (after: string | null, handlers: StreamHandlers, signal: AbortSignal) => Promise<void>
}

export interface StreamHandlers {
	onEvent: (ev: BoardEvent) => void
	onState: (state: string) => void
	onPanes: (data: { panes?: Record<string, PaneInfo>; leadPane?: string | null }) => void
}

async function request<T>(root: string, path: string, init?: RequestInit): Promise<T> {
	let res: Response
	try {
		res = await fetch(`${root}${path}`, { ...init, headers: { 'content-type': 'application/json' } })
	} catch {
		throw new Error(`board UI server not reachable at ${root}`)
	}
	const data = (await res.json().catch(() => ({}))) as { error?: string }
	if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
	return data as T
}

function send<T>(root: string, path: string, body: unknown = {}): Promise<T> {
	return request<T>(root, path, { method: 'POST', body: JSON.stringify(body) })
}

export function createApi(base: string): BoardApi {
	const root = base.replace(/\/+$/, '')
	const id = encodeURIComponent

	return {
		snapshot: () => request(root, '/ui-api/snapshot'),
		thread: (m) => request(root, `/ui-api/thread/${id(m)}`),
		unblock: (m) => send(root, `/ui-api/tasks/${id(m)}/unblock`),
		cancel: (m, reason) => send(root, `/ui-api/tasks/${id(m)}/cancel`, { reason }),
		reopen: (m) => send(root, `/ui-api/tasks/${id(m)}/reopen`),
		reply: (m, text) => send(root, `/ui-api/threads/${id(m)}/reply`, { text }),
		edit: (m, text) => send(root, `/ui-api/messages/${id(m)}/edit`, { text }),
		delete: (m) => send(root, `/ui-api/messages/${id(m)}/delete`),
		clearQueued: (ids) => send(root, '/ui-api/tasks/clear', { ids }),
		setWorkStatus: (m, status) => send(root, `/ui-api/work/${id(m)}/status`, { status }),
		react: (m, emoji, remove) => send(root, `/ui-api/threads/${id(m)}/react`, { emoji, remove }),
		focusPane: (pane) => send(root, `/ui-api/panes/${id(pane)}/focus`),
		attachmentUrl: (att) => `${root}/ui-api/attachments/${id(att)}`,
		stream: async (after, handlers, signal) => {
			const qs = after ? `?after=${id(after)}` : ''
			const res = await fetch(`${root}/ui-api/stream${qs}`, { signal, headers: { accept: 'text/event-stream' } })
			if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
			const decoder = new TextDecoder()
			let buffer = ''
			// A reader, not `for await`: a native build's response body isn't async iterable.
			const reader = res.body.getReader()
			for (;;) {
				const { done, value } = await reader.read()
				if (done) break
				buffer += decoder.decode(value, { stream: true })
				let end = buffer.indexOf('\n\n')
				while (end >= 0) {
					dispatchSse(buffer.slice(0, end), handlers)
					buffer = buffer.slice(end + 2)
					end = buffer.indexOf('\n\n')
				}
			}
		},
	}
}

export function dispatchSse(block: string, handlers: StreamHandlers) {
	let event = 'message'
	const data: string[] = []
	for (const line of block.split('\n')) {
		if (line.startsWith('event:')) event = line.slice(6).trim()
		else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
	}
	if (!data.length) return
	let parsed: unknown
	try {
		parsed = JSON.parse(data.join('\n'))
	} catch {
		return
	}
	if (event === 'state') handlers.onState(String((parsed as { state?: string }).state ?? ''))
	else if (event === 'board') handlers.onEvent(parsed as BoardEvent)
	else if (event === 'panes') handlers.onPanes(parsed as { panes?: Record<string, PaneInfo>; leadPane?: string | null })
}

export function createState(): State {
	return {
		messages: new Map(),
		replies: new Map(),
		channels: [...DEFAULT_CHANNELS],
		panes: {},
		leadPane: null,
		repoUrls: {},
		issueUrlTemplate: '',
		cursor: null,
		conn: 'connecting',
		loaded: false,
		view: 'inbox',
		filter: 'open',
		search: '',
		selectedId: null,
		focus: 'list',
		mode: 'normal',
		replyDraft: '',
		editDraft: '',
		detailOffset: 0,
		listOffset: 0,
		confirm: null,
		openTargets: null,
		help: false,
		toast: null,
		pendingDelivery: new Map(),
		rev: 0,
	}
}

function unwrap(item: ThreadSummary | BoardMessage): BoardMessage {
	return 'message' in item ? item.message : item
}

// Derived lists, worked out once per data change and view.
interface Derived {
	key: string
	roots: BoardMessage[]
	blocked: BoardMessage[]
	visible: BoardMessage[]
	groups: Group[]
	nav: NavItem[]
}

const derivedOf = new WeakMap<State, Derived>()

function derive(state: State): Derived {
	const key = `${state.rev}|${state.view}|${state.filter}|${state.search}|${state.channels.join(',')}`
	const cached = derivedOf.get(state)
	if (cached?.key === key) return cached
	const roots = [...state.messages.values()]
		.filter((m) => !m.re && !m.deleted)
		.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
	const blocked = roots.filter((m) => m.task?.state === 'blocked')
	const visible = visibleOf(state, roots)
	const next = { key, roots, blocked, visible, groups: groupsOf(state.view, visible), nav: navOf(state, roots, blocked) }
	derivedOf.set(state, next)
	return next
}

export const rootsOf = (state: State) => derive(state).roots
export const blockedOf = (state: State) => derive(state).blocked
export const visibleItems = (state: State) => derive(state).visible
export const groupedItems = (state: State) => derive(state).groups
export const navItems = (state: State) => derive(state).nav
export const selectedOf = (state: State) => (state.selectedId ? state.messages.get(state.selectedId) ?? null : null)

export function showsFilter(view: NavView) {
	return view === 'work' || view === 'tasks' || view === 'ch:work' || view.startsWith('ch:outbox/')
}

export function viewTitle(view: NavView) {
	if (view === 'inbox') return 'Inbox'
	if (view === 'work') return 'My work'
	if (view === 'tasks') return 'All tasks'
	if (view === 'activity') return 'Activity'
	return `#${view.slice(3)}`
}

function workFilter(list: BoardMessage[], filter: FilterMode) {
	if (filter === 'open') return list.filter((m) => m.labels?.status !== 'done')
	if (filter === 'blocked') return list.filter((m) => ['blocked', 'waiting'].includes(m.labels?.status ?? ''))
	if (filter === 'done') return list.filter((m) => m.labels?.status === 'done')
	return list
}

const CLOSED = ['completed', 'canceled']

// The same rules as the web UI's list (ui/src/App.tsx), so both show the same items.
function visibleOf(state: State, roots: BoardMessage[]) {
	const { view, filter } = state
	let list = roots
	if (view === 'inbox') {
		list = list.filter((m) => m.task?.state === 'blocked')
	} else if (view === 'work') {
		list = workFilter(list.filter((m) => m.channel === 'work'), filter)
	} else if (view === 'tasks') {
		list = list.filter((m) => Boolean(m.task))
		if (filter === 'open') list = list.filter((m) => !CLOSED.includes(m.task!.state))
		else if (filter === 'blocked') list = list.filter((m) => m.task!.state === 'blocked')
		else if (filter === 'done') list = list.filter((m) => CLOSED.includes(m.task!.state))
	} else if (view.startsWith('ch:')) {
		const ch = canonicalChannel(view.slice(3))
		list = list.filter((m) => canonicalChannel(m.channel) === ch)
		if (ch === 'work') {
			list = workFilter(list, filter)
		} else if (ch.startsWith('outbox/')) {
			if (filter === 'open') list = list.filter((m) => !m.task || !CLOSED.includes(m.task.state))
			else if (filter === 'blocked') list = list.filter((m) => m.task?.state === 'blocked')
			else if (filter === 'done') list = list.filter((m) => m.task && CLOSED.includes(m.task.state))
		}
	}
	const q = state.search.trim().toLowerCase()
	if (q) {
		list = list.filter((m) =>
			`${m.text} ${m.channel} ${badgeIdOf(m)} ${authorName(m)} ${JSON.stringify(m.labels)}`.toLowerCase().includes(q),
		)
	}
	return list
}

function groupsOf(view: NavView, visible: BoardMessage[]): Group[] {
	if (view === 'work' || view === 'ch:work') {
		const buckets = [
			{ label: 'In progress', statuses: ['doing'] },
			{ label: 'Waiting or blocked', statuses: ['waiting', 'blocked'] },
			{ label: 'Todo', statuses: ['todo'] },
			{ label: 'Done', statuses: ['done'] },
		]
		return buckets
			.map((b) => ({ label: b.label, items: visible.filter((m) => b.statuses.includes(m.labels?.status ?? 'doing')) }))
			.filter((g) => g.items.length > 0)
	}
	if (view === 'activity' || view === 'ch:alerts') {
		return visible.length ? [{ label: view === 'ch:alerts' ? 'Recent alerts' : 'Latest activity', items: visible }] : []
	}
	const buckets = [
		{ label: 'Awaiting approval', states: ['blocked'] },
		{ label: 'Ready or in progress', states: ['ready', 'claimed', 'waiting'] },
		{ label: 'Failed', states: ['failed'] },
		{ label: 'Completed or canceled', states: ['completed', 'canceled'] },
	]
	const out = buckets
		.map((b) => ({ label: b.label, items: visible.filter((m) => m.task && b.states.includes(m.task.state)) }))
		.filter((g) => g.items.length > 0)
	const threads = visible.filter((m) => !m.task)
	if (threads.length) out.push({ label: 'Threads', items: threads })
	return out
}

function navOf(state: State, roots: BoardMessage[], blocked: BoardMessage[]): NavItem[] {
	const counts: Record<string, number> = {}
	for (const m of roots) {
		const ch = canonicalChannel(m.channel)
		const counted = ch === 'work' ? m.labels?.status !== 'done' : ch === 'alerts' || m.task?.state === 'blocked'
		if (counted) counts[ch] = (counts[ch] ?? 0) + 1
	}
	return [
		{ view: 'inbox', label: 'Inbox', count: blocked.length, hot: true },
		{ view: 'work', label: 'My work', count: counts.work ?? 0, hot: false },
		{ view: 'tasks', label: 'All tasks', count: roots.filter((m) => m.task).length, hot: false },
		{ view: 'activity', label: 'Activity', count: 0, hot: false },
		...state.channels.map((ch) => ({
			view: `ch:${ch}` as NavView,
			label: `#${ch}`,
			count: counts[ch] ?? 0,
			hot: ch.startsWith('outbox/'),
		})),
	]
}

/** The files a draft will post with: the ones its block names, or the newest set in the thread. */
export function effectiveAttachments(root: BoardMessage, replies: BoardMessage[]): BoardAttachment[] {
	const byId = new Map<string, BoardAttachment>()
	for (const a of root.attachments ?? []) byId.set(a.id, a)
	for (const r of replies) for (const a of r.attachments ?? []) byId.set(a.id, a)
	const configured = root.blocks?.[0]?.data?.attachments
	if (Array.isArray(configured)) {
		const resolved = configured.map((a) => (typeof a === 'string' ? byId.get(a) : undefined)).filter((a): a is BoardAttachment => Boolean(a))
		if (resolved.length || configured.length === 0) return resolved
	}
	if (root.attachments?.length) return root.attachments
	return [...replies].reverse().find((r) => r.attachments?.length)?.attachments ?? []
}

/** The pane a draft's approval or reply is delivered to: its own while live, else the lead's. */
export function routedPane(state: State, m: BoardMessage) {
	const own = typeof m.blocks?.[0]?.data?.pane === 'string' ? (m.blocks[0].data.pane as string) : null
	if (!own) return { own: null, routed: null, info: undefined, fallback: false, working: false }
	const ownLive = Boolean(state.panes[own]?.live)
	const lead = state.leadPane && state.panes[state.leadPane]?.live ? state.leadPane : null
	const routed = ownLive ? own : lead
	const info = routed ? state.panes[routed] : undefined
	return { own, routed, info, fallback: Boolean(routed && routed !== own), working: Boolean(info?.live && info.state === 'working') }
}

/** The pane that has the keys: the item's while a reply or a draft is being typed, else the focused one. */
export function activePane(state: State): Pane {
	if (state.mode === 'reply' || state.mode === 'edit') return 'detail'
	return state.mode === 'search' ? 'list' : state.focus
}

export const isEditableDraft = (m: BoardMessage | null) => Boolean(m && m.channel.startsWith('outbox/') && m.task?.state === 'blocked')
export const isWorkItem = (m: BoardMessage | null) => Boolean(m && m.channel === 'work' && !m.task)

export function workStatusOf(m: BoardMessage) {
	const block = m.blocks?.[0]?.data?.status
	return m.labels?.status ?? (typeof block === 'string' ? block : undefined)
}

export interface Board {
	state: State
	start: () => void
	stop: () => void
	refresh: () => Promise<void>
	setView: (view: NavView) => void
	moveView: (delta: number) => void
	setFilter: (filter: FilterMode) => void
	setSearch: (search: string) => void
	select: (id: string | null) => void
	moveSelection: (delta: number) => void
	selectEdge: (last: boolean) => void
	approve: () => void
	cancelTask: () => void
	reopen: () => void
	markDone: () => void
	react: () => void
	focusAgentPane: () => void
	startReply: () => void
	sendReply: () => void
	startEdit: () => void
	saveEdit: () => void
	discardEdit: () => void
	askDelete: () => void
	askClear: () => void
	confirm: () => void
	showOpenTargets: () => void
	open: (url: string) => void
	notify: (text: string, err?: boolean) => void
}

export interface BoardOptions {
	api: BoardApi
	redraw: () => void
	openUrl: (url: string) => void
	/** True while an AI agent is driving the app: what only a person may do is refused. */
	agentDriving?: () => boolean
	setTimer?: (fn: () => void, ms: number) => unknown
}

export function createBoard(options: BoardOptions): Board {
	const { api, redraw } = options
	const state = createState()
	const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
	let stopped = false
	let abort: AbortController | null = null

	function notify(text: string, err = false) {
		const toast = { text, err }
		state.toast = toast
		redraw()
		setTimer(() => {
			if (state.toast === toast) {
				state.toast = null
				redraw()
			}
		}, 3500)
	}

	function fail(e: unknown) {
		notify(e instanceof Error ? e.message : String(e), true)
	}

	function merge(list: BoardMessage[]) {
		let changed = false
		for (const m of list) {
			if (!m?.id) continue
			if ((state.messages.get(m.id)?.version ?? -1) > (m.version ?? 0)) continue
			state.messages.set(m.id, m)
			changed = true
		}
		if (changed) state.rev++
		return changed
	}

	/** Keeps a selection that's still listed, or takes the first item. */
	function settle() {
		const visible = visibleItems(state)
		if (!visible.length) {
			if (state.selectedId !== null) select(null)
		} else if (!state.selectedId || !visible.some((m) => m.id === state.selectedId)) {
			select(visible[0].id)
		}
		redraw()
	}

	function select(id: string | null) {
		if (id === state.selectedId) return
		state.selectedId = id
		state.detailOffset = 0
		if (state.mode === 'edit' || state.mode === 'reply') state.mode = 'normal'
		redraw()
		if (id) void loadThread(id)
	}

	async function loadThread(id: string) {
		try {
			const res = await api.thread(id)
			merge([res.message])
			state.replies.set(id, res.replies ?? [])
			if (res.panes) state.panes = res.panes
			if (res.repoUrls) state.repoUrls = { ...state.repoUrls, ...res.repoUrls }
			if (res.leadPane !== undefined) state.leadPane = res.leadPane ?? null
			redraw()
		} catch {
			// The list still shows the item; its thread loads on the next refresh.
		}
	}

	async function refresh() {
		const snap = await api.snapshot()
		const all: BoardMessage[] = []
		for (const t of snap.tasks ?? []) all.push(unwrap(t))
		for (const a of snap.activity ?? []) all.push(unwrap(a))
		for (const list of Object.values(snap.byChannel ?? {})) for (const item of list) all.push(unwrap(item))
		merge(all)
		const active = new Set(all.filter((m) => !m.re && !m.deleted && m.channel).map((m) => canonicalChannel(m.channel)))
		const channels = new Set([
			...DEFAULT_CHANNELS,
			...(snap.channels ?? []).map(canonicalChannel).filter((ch) => active.has(ch)),
			...active,
		])
		state.channels = [...channels]
		state.panes = snap.panes ?? {}
		if (snap.repoUrls) state.repoUrls = { ...state.repoUrls, ...snap.repoUrls }
		if (snap.leadPane !== undefined) state.leadPane = snap.leadPane ?? null
		if (snap.config?.issueUrlTemplate) state.issueUrlTemplate = snap.config.issueUrlTemplate
		if (snap.cursor) state.cursor = snap.cursor
		state.loaded = true
		settle()
	}

	function onEvent(ev: BoardEvent) {
		if (ev.cursor) state.cursor = ev.cursor
		const m = ev.message
		if (!m) return
		if (m.re) {
			const list = state.replies.get(m.re) ?? []
			const at = list.findIndex((x) => x.id === m.id)
			state.replies.set(m.re, at >= 0 ? list.map((x, i) => (i === at ? m : x)) : [...list, m])
			if (m.by?.profile != null) state.pendingDelivery.delete(m.re)
			redraw()
			return
		}
		merge([m])
		if (m.channel && !m.deleted) {
			const ch = canonicalChannel(m.channel)
			if (!state.channels.includes(ch)) state.channels = [...state.channels, ch]
		}
		settle()
	}

	const sleep = (ms: number) => new Promise<void>((resolve) => setTimer(resolve, ms))

	async function run() {
		while (!stopped) {
			try {
				await refresh()
				abort = new AbortController()
				state.conn = 'live'
				redraw()
				await api.stream(
					state.cursor,
					{
						onEvent,
						onState: (s) => {
							state.conn = s === 'live' ? 'live' : 'retrying'
							redraw()
						},
						onPanes: (data) => {
							if (data.panes) state.panes = data.panes
							if (data.leadPane !== undefined) state.leadPane = data.leadPane ?? null
							redraw()
						},
					},
					abort.signal,
				)
			} catch (e) {
				if (stopped) return
				if (!state.loaded && state.conn !== 'offline') fail(e)
			}
			if (stopped) return
			state.conn = state.loaded ? 'retrying' : 'offline'
			redraw()
			await sleep(1500)
		}
	}

	function markPending(id: string) {
		const stamp = Date.now()
		state.pendingDelivery.set(id, stamp)
		setTimer(() => {
			if (state.pendingDelivery.get(id) === stamp) {
				state.pendingDelivery.delete(id)
				redraw()
			}
		}, 12000)
	}

	/** Refuses what only a person may do while an agent has the keys. */
	function personOnly(what: string) {
		if (!options.agentDriving?.()) return true
		notify(`${what} needs a person at the keyboard`, true)
		return false
	}

	function setView(view: NavView) {
		if (view === state.view) return
		state.view = view
		state.listOffset = 0
		settle()
	}

	function moveSelection(delta: number) {
		const visible = visibleItems(state)
		if (!visible.length) return
		const at = visible.findIndex((m) => m.id === state.selectedId)
		const next = Math.max(0, Math.min(visible.length - 1, (at < 0 ? 0 : at) + delta))
		select(visible[next].id)
	}

	async function act(run: () => Promise<{ message: BoardMessage }>, done: string) {
		try {
			const { message } = await run()
			merge([message])
			notify(done)
			settle()
		} catch (e) {
			fail(e)
		}
	}

	return {
		state,
		start: () => void run(),
		stop: () => {
			stopped = true
			abort?.abort()
		},
		refresh: async () => {
			try {
				await refresh()
				notify('Refreshed')
			} catch (e) {
				fail(e)
			}
		},
		setView,
		moveView: (delta) => {
			const nav = navItems(state)
			const at = nav.findIndex((n) => n.view === state.view)
			setView(nav[Math.max(0, Math.min(nav.length - 1, (at < 0 ? 0 : at) + delta))].view)
		},
		setFilter: (filter) => {
			state.filter = filter
			settle()
		},
		setSearch: (search) => {
			state.search = search
			settle()
		},
		select,
		moveSelection,
		selectEdge: (last) => {
			const visible = visibleItems(state)
			if (visible.length) select(visible[last ? visible.length - 1 : 0].id)
		},
		approve: () => {
			const m = selectedOf(state)
			if (!m || m.task?.state !== 'blocked' || !personOnly('Approving')) return
			void act(async () => {
				const res = await api.unblock(m.id)
				markPending(m.id)
				return res
			}, `Approved #${m.id}: sent to the agent`)
		},
		cancelTask: () => {
			const m = selectedOf(state)
			if (!m || m.task?.state !== 'blocked' || !personOnly('Canceling')) return
			void act(() => api.cancel(m.id, 'Canceled by user'), `Canceled #${m.id}`)
		},
		reopen: () => {
			const m = selectedOf(state)
			if (!m) return
			if (m.task?.state === 'failed') void act(() => api.reopen(m.id), `Reopened #${m.id}`)
			else if (isWorkItem(m) && workStatusOf(m) === 'done') void act(() => api.setWorkStatus(m.id, 'doing'), `Reopened #${m.id}`)
		},
		markDone: () => {
			const m = selectedOf(state)
			if (!m || !isWorkItem(m) || workStatusOf(m) === 'done') return
			void act(() => api.setWorkStatus(m.id, 'done'), `Marked #${m.id} done`)
		},
		react: () => {
			const m = selectedOf(state)
			if (!m) return
			const thumbs = m.reactions?.thumbs_up ?? m.reactions?.['+1'] ?? []
			const mine = thumbs.some((a) => !a.includes('+'))
			void (async () => {
				try {
					await api.react(m.id, 'thumbs_up', mine)
					await loadThread(m.id)
				} catch (e) {
					fail(e)
				}
			})()
		},
		focusAgentPane: () => {
			const m = selectedOf(state)
			const pane = m ? routedPane(state, m).routed : null
			if (!pane) return notify('No live agent pane for this item', true)
			api.focusPane(pane).catch((e) => notify(`Could not focus ${pane}: ${(e as Error).message}`, true))
		},
		startReply: () => {
			if (!selectedOf(state)) return
			state.mode = 'reply'
			redraw()
		},
		sendReply: () => {
			const m = selectedOf(state)
			const text = state.replyDraft.trim()
			if (!m || !text) return
			state.mode = 'normal'
			redraw()
			void (async () => {
				try {
					const { message } = await api.reply(m.id, text)
					const list = state.replies.get(m.id) ?? []
					if (!list.some((x) => x.id === message.id)) state.replies.set(m.id, [...list, message])
					state.replyDraft = ''
					if (state.selectedId === m.id) state.detailOffset = Number.MAX_SAFE_INTEGER
					markPending(m.id)
					notify('Reply sent')
				} catch (e) {
					fail(e)
				}
			})()
		},
		startEdit: () => {
			const m = selectedOf(state)
			if (!m || !isEditableDraft(m)) return
			state.editDraft = stripSchemaBlocks(m.text)
			state.mode = 'edit'
			redraw()
		},
		saveEdit: () => {
			const m = selectedOf(state)
			const body = state.editDraft.trim()
			if (!m || state.mode !== 'edit') return
			if (!body) return notify('A draft needs some text', true)
			state.mode = 'normal'
			if (body === stripSchemaBlocks(m.text).trim()) return redraw()
			void act(() => api.edit(m.id, mergeWithSchemaBlocks(body, m.text)), 'Draft saved')
		},
		discardEdit: () => {
			const m = selectedOf(state)
			if (state.mode !== 'edit') return
			state.mode = 'normal'
			if (m && state.editDraft.trim() !== stripSchemaBlocks(m.text).trim()) notify('Edits discarded')
			else redraw()
		},
		askDelete: () => {
			const m = selectedOf(state)
			if (!m || !personOnly('Deleting')) return
			state.confirm = {
				kind: 'delete',
				ids: [m.id],
				title: `Delete #${m.id}?`,
				body: `${titleOf(m)}. This removes the item from the board and can't be undone.`,
				action: 'Delete item',
			}
			redraw()
		},
		askClear: () => {
			if (!personOnly('Clearing')) return
			const blocked = blockedOf(state)
			const scope = state.view.startsWith('ch:outbox/') ? canonicalChannel(state.view.slice(3)) : null
			const ids = (scope ? blocked.filter((m) => canonicalChannel(m.channel) === scope) : blocked).map((m) => m.id)
			if (!ids.length) return notify('Nothing queued to clear')
			const items = ids.length === 1 ? 'item' : 'items'
			state.confirm = {
				kind: 'clear',
				ids,
				title: `Clear ${ids.length} queued ${items}${scope ? ` in #${scope}` : ''}?`,
				body: `This cancels and removes ${ids.length === 1 ? 'this pending draft' : `all ${ids.length} pending drafts`}. It can't be undone.`,
				action: ids.length === 1 ? 'Clear item' : `Clear all ${ids.length}`,
			}
			redraw()
		},
		confirm: () => {
			const ask = state.confirm
			state.confirm = null
			redraw()
			if (!ask || !personOnly(ask.kind === 'delete' ? 'Deleting' : 'Clearing')) return
			void (async () => {
				try {
					if (ask.kind === 'delete') {
						await api.delete(ask.ids[0])
						markDeleted(ask.ids)
						notify(`Deleted #${ask.ids[0]}`)
					} else {
						const { cleared, failed } = await api.clearQueued(ask.ids)
						markDeleted(cleared)
						if (failed.length) notify(`Cleared ${cleared.length}, failed ${failed.length}`, true)
						else notify(`Cleared ${cleared.length} queued ${cleared.length === 1 ? 'item' : 'items'}`)
					}
					settle()
				} catch (e) {
					fail(e)
				}
			})()
		},
		showOpenTargets: () => {
			const m = selectedOf(state)
			if (!m) return
			const targets = openTargetsOf(state, m, api)
			if (!targets.length) return notify('Nothing to open for this item')
			state.openTargets = targets
			redraw()
		},
		open: (url) => {
			state.openTargets = null
			redraw()
			try {
				options.openUrl(url)
			} catch (e) {
				fail(e)
			}
		},
		notify,
	}

	function markDeleted(ids: string[]) {
		for (const id of ids) {
			const m = state.messages.get(id)
			if (m) state.messages.set(id, { ...m, deleted: true })
		}
		state.rev++
	}
}

/** What `o` offers: the item's links, then its files, served by the board UI server. */
export function openTargetsOf(state: State, m: BoardMessage, api: Pick<BoardApi, 'attachmentUrl'>): OpenTarget[] {
	const link = primaryLinkOf(m, state.issueUrlTemplate, state.repoUrls)
	const out: OpenTarget[] = []
	const add = (label: string, url?: string) => {
		if (url && !out.some((t) => t.url === url)) out.push({ label, url })
	}
	add(link.mrRef ? `Pull request ${link.mrRef}` : 'Pull request', link.mrHref)
	add(link.ticket ? `Issue ${link.ticket}` : 'Issue', link.ticketHref)
	add('Chat thread', link.threadUrl)
	add('Link', link.url)
	add('Repository', link.repoUrl)
	const replies = state.replies.get(m.id) ?? []
	const files = [...effectiveAttachments(m, replies), ...replies.flatMap((r) => r.attachments ?? [])]
	for (const a of files) add(a.name, api.attachmentUrl(a.id))
	return out
}
