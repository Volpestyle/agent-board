import { createAgent, registerTools, type AgentAction } from '@ui-sdk/react/agent'

function allowStep(step: AgentAction): boolean {
	if (step.confirm) return false
	return true
}

export const boardAgent = createAgent({ allow: allowStep })

export interface FocusState {
	view: string
	selectedId: string | null
	channel: string | null
	ticket: string | null
	state: string | null
	editingDraft: boolean
	visibleIds: string[]
	customViews: string[]
}

export interface PresentArgs {
	id?: string
	ticket?: string
	view?: string
	editDraft?: boolean
}

export interface ComposeViewArgs {
	id?: string
	name: string
	channels?: string[]
	tickets?: string[]
	states?: string[]
	query?: string
	remove?: boolean
}

export interface BoardWebMcpHandlers {
	getFocus: () => FocusState
	present: (args: PresentArgs) => { ok: boolean; selectedId: string | null; view: string; error?: string }
	composeView: (args: ComposeViewArgs) => { ok: boolean; viewId: string; customViews: string[] }
}

let handlers: BoardWebMcpHandlers = {
	getFocus: () => ({
		view: 'inbox',
		selectedId: null,
		channel: null,
		ticket: null,
		state: null,
		editingDraft: false,
		visibleIds: [],
		customViews: [],
	}),
	present: () => ({ ok: false, selectedId: null, view: 'inbox', error: 'Board not mounted' }),
	composeView: (a) => ({ ok: false, viewId: a.id ?? '', customViews: [] }),
}

export function setWebMcpHandlers(next: BoardWebMcpHandlers): void {
	handlers = next
}

export function mountWebMcp(): () => void {
	const unregisterUi = registerTools(boardAgent, { allow: allowStep })
	const ac = new AbortController()
	const mc = (document as unknown as {
		modelContext?: {
			registerTool: (
				tool: {
					name: string
					description: string
					inputSchema: object
					annotations?: object
					execute: (input: Record<string, unknown>) => unknown
				},
				opts?: { signal?: AbortSignal },
			) => Promise<void>
		}
	}).modelContext

	mc?.registerTool(
		{
			name: 'board_current_focus',
			description: 'Return what the user is currently looking at in Agent Board (active view, selected item id/channel/ticket/state, whether inline draft mode is open, visible item ids, and pinned custom views).',
			inputSchema: { type: 'object', properties: {} },
			annotations: { readOnlyHint: true },
			execute: () => handlers.getFocus(),
		},
		{ signal: ac.signal },
	).catch(() => {})

	mc?.registerTool(
		{
			name: 'board_present',
			description: 'Jump the open Board UI directly to an item by id or ticket (switching views automatically if needed) and optionally open inline draft editing mode so the user can tweak wording before approving.',
			inputSchema: {
				type: 'object',
				properties: {
					id: { type: 'string', description: 'Message/task ID to focus' },
					ticket: { type: 'string', description: 'Issue/ticket identifier (e.g. #128 or ENG-128) to focus' },
					view: { type: 'string', description: 'Optional view or channel name (inbox, work, tasks, activity, alerts, outbox/issues, outbox/pr, outbox/chat, etc.)' },
					editDraft: { type: 'boolean', description: 'Open inline draft editor when focusing a blocked outbox draft' },
				},
			},
			annotations: { readOnlyHint: false },
			execute: (input) => handlers.present(input as unknown as PresentArgs),
		},
		{ signal: ac.signal },
	).catch(() => {})

	mc?.registerTool(
		{
			name: 'board_compose_view',
			description: 'Create, update, or remove a composable dynamic view in the Board sidebar combining items across channels, tickets, states, or search query (for example a war-room view or per-feature view).',
			inputSchema: {
				type: 'object',
				required: ['name'],
				properties: {
					id: { type: 'string', description: 'Optional stable slug id for the view' },
					name: { type: 'string', description: 'Display name shown in the sidebar' },
					channels: { type: 'array', items: { type: 'string' }, description: 'Channel paths to include (e.g. ["work", "alerts", "outbox/issues"])' },
					tickets: { type: 'array', items: { type: 'string' }, description: 'Issue/ticket keys to include (e.g. ["#128"])' },
					states: { type: 'array', items: { type: 'string' }, description: 'Task or work states to include (e.g. ["blocked", "doing", "waiting"])' },
					query: { type: 'string', description: 'Substring match against item text/labels' },
					remove: { type: 'boolean', description: 'Set true to remove this custom view' },
				},
			},
			annotations: { readOnlyHint: false },
			execute: (input) => handlers.composeView(input as unknown as ComposeViewArgs),
		},
		{ signal: ac.signal },
	).catch(() => {})

	;(window as unknown as Record<string, unknown>).__boardAgent = boardAgent
	return () => {
		unregisterUi()
		ac.abort()
	}
}
