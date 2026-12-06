import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTestApp } from 'tui'
import { createAgent } from 'tui/agent'
import type { BoardMessage } from '../ui/src/types.ts'
import { allowAgentStep, createKeys } from './keys.ts'
import { type BoardApi, createBoard, dispatchSse } from './store.ts'
import { createView, layoutOf } from './view.ts'

let nextId = 1

function message(over: Partial<BoardMessage> & { channel: string; text: string }): BoardMessage {
	const id = String(nextId++)
	return {
		id,
		re: null,
		labels: {},
		reactions: {},
		by: { actor: 'local:user:me+claude', principal: 'local:user:me', profile: 'claude' },
		createdAt: new Date(Date.now() - Number(id) * 60_000).toISOString(),
		attachments: [],
		blocks: [],
		version: 1,
		revision: 1,
		...over,
	}
}

function draft(ticket: string, text: string) {
	return message({
		channel: 'outbox/issues',
		text: `## Issue comment: \`${ticket}\`\n\n${text}`,
		labels: { ticket },
		blocks: [{ schema: 'outbox-linear', version: 1, data: { ticket, action: 'comment' } }],
		task: { state: 'blocked', owner: 'me', by: 'me', epoch: 1, blocked: { reason: `Approve issue comment on ${ticket}` } },
	})
}

function work(ticket: string, status: string, summary: string) {
	return message({
		channel: 'work',
		text: `## ${ticket}: ${summary}\n\n${summary}`,
		labels: { ticket, status },
		blocks: [{ schema: 'work-item', version: 1, data: { ticket, status } }],
	})
}

/** A board in memory, with every write it was asked for. */
function fakeApi(messages: BoardMessage[]) {
	const calls: string[] = []
	const byId = new Map(messages.map((m) => [m.id, m]))
	const bump = (id: string, change: (m: BoardMessage) => BoardMessage) => {
		const next = change({ ...byId.get(id)!, version: byId.get(id)!.version + 1 })
		byId.set(id, next)
		return { message: next }
	}
	const api: BoardApi = {
		snapshot: async () => ({
			me: {},
			channels: [...new Set(messages.map((m) => m.channel))],
			tasks: [...byId.values()].filter((m) => m.task),
			activity: [...byId.values()].map((m) => ({ message: m })),
			byChannel: {},
			cursor: null,
			panes: {},
		}),
		thread: async (id) => ({ message: byId.get(id)!, replies: [], cursor: '', panes: {} }),
		unblock: async (id) => (calls.push(`unblock ${id}`), bump(id, (m) => ({ ...m, task: { ...m.task!, state: 'ready' } }))),
		cancel: async (id) => (calls.push(`cancel ${id}`), bump(id, (m) => ({ ...m, task: { ...m.task!, state: 'canceled' } }))),
		reopen: async (id) => (calls.push(`reopen ${id}`), bump(id, (m) => m)),
		reply: async (id, text) => (calls.push(`reply ${id} ${text}`), { message: message({ channel: 'outbox/issues', text, re: id }) }),
		edit: async (id, text) => (calls.push(`edit ${id} ${text}`), bump(id, (m) => ({ ...m, text }))),
		delete: async (id) => (calls.push(`delete ${id}`), { ok: true }),
		clearQueued: async (ids) => (calls.push(`clear ${ids.join(',')}`), { cleared: ids, failed: [] }),
		setWorkStatus: async (id, status) => (calls.push(`status ${id} ${status}`), bump(id, (m) => ({ ...m, labels: { ...m.labels, status } }))),
		react: async (id) => (calls.push(`react ${id}`), { ok: true }),
		focusPane: async (id) => (calls.push(`focus ${id}`), { ok: true }),
		attachmentUrl: (id) => `http://board.test/ui-api/attachments/${id}`,
		stream: (_after, _handlers, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')))),
	}
	return { api, calls }
}

const turn = () => new Promise((resolve) => setImmediate(resolve))

async function start(messages: BoardMessage[], size = { columns: 120, rows: 30 }) {
	const { api, calls } = fakeApi(messages)
	let agentDriving = false
	let app: ReturnType<typeof createTestApp> | null = null
	const opened: string[] = []
	const board = createBoard({
		api,
		redraw: () => app?.frame.redraw(),
		openUrl: (url) => opened.push(url),
		agentDriving: () => agentDriving,
		setTimer: () => 0,
	})
	const { view, screen } = createView(board)
	app = createTestApp({ ...size, mouse: true, view, keys: createKeys(board, screen, () => {}) })
	board.start()
	await turn()
	await turn()
	const running = app
	const text = () => (running.settle(), running.screen().join('\n'))
	const agent = createAgent(running, {
		allow: (action) => {
			agentDriving = true
			queueMicrotask(() => {
				agentDriving = false
			})
			return allowAgentStep(board.state, action)
		},
	})
	return { app: running, board, calls, opened, text, agent, stop: () => board.stop() }
}

test('the inbox lists drafts awaiting approval, with the first one open', async () => {
	const a = draft('PROJ-1', 'First draft body')
	const b = draft('PROJ-2', 'Second draft body')
	const t = await start([a, b, work('PROJ-3', 'doing', 'Build the thing')])
	const screen = t.text()
	assert.match(screen, /2 awaiting approval/)
	assert.match(screen, /Awaiting approval/)
	assert.match(screen, /First draft body/)
	assert.doesNotMatch(screen, /Build the thing/)
	t.app.press('j')
	await turn()
	assert.equal(t.board.state.selectedId, b.id)
	assert.match(t.text(), /Second draft body/)
	t.stop()
})

test('a approves the selected draft, and a pasted a does not', async () => {
	const a = draft('PROJ-1', 'Body')
	const t = await start([a])
	t.app.input('ax')
	await turn()
	assert.deepEqual(t.calls, [])
	t.app.press('a')
	await turn()
	assert.deepEqual(t.calls, [`unblock ${a.id}`])
	assert.match(t.text(), /Inbox clear/)
	t.stop()
})

test('an agent can look around but never approve, cancel, delete or clear', async () => {
	const a = draft('PROJ-1', 'Body')
	const b = draft('PROJ-2', 'Other body')
	const t = await start([a, b])
	assert.equal(t.agent.act({ steps: [{ ref: 'Items', action: 'select', args: [b.id] }] }).ok, true)
	assert.equal(t.board.state.selectedId, b.id)
	for (const key of ['a', 'x', 'D', 'C', 'shift+d']) {
		const result = t.agent.act({ steps: [{ ref: '', action: 'press', args: [key] }] })
		assert.equal(result.ok, false, key)
	}
	assert.equal(t.agent.act({ steps: [{ ref: '', action: 'type', args: ['ja'] }] }).ok, false)
	await turn()
	assert.deepEqual(t.calls, [])
	assert.equal(t.board.state.confirm, null)

	// A person opens the confirmation; an agent can't answer it.
	t.app.press('D')
	assert.ok(t.board.state.confirm)
	assert.equal(t.agent.act({ steps: [{ ref: 'confirm-choice', action: 'select', args: ['yes'] }] }).ok, false)
	assert.equal(t.agent.act({ steps: [{ ref: '', action: 'press', args: ['down', 'enter'] }] }).ok, false)
	await turn()
	assert.deepEqual(t.calls, [])
	t.stop()
})

test('what only a person may do is refused while an agent has the keys, even if a step gets through', async () => {
	let driving = true
	const { api, calls } = fakeApi([draft('PROJ-1', 'Body')])
	const board = createBoard({ api, redraw: () => {}, openUrl: () => {}, agentDriving: () => driving, setTimer: () => 0 })
	board.start()
	await turn()
	await turn()
	board.approve()
	board.cancelTask()
	board.askDelete()
	board.askClear()
	await turn()
	assert.deepEqual(calls, [])
	assert.equal(board.state.confirm, null)
	assert.match(board.state.toast?.text ?? '', /needs a person/)
	driving = false
	board.askDelete()
	assert.ok(board.state.confirm)
	board.stop()
})

test('deleting asks first, and keeps the item unless Delete is picked', async () => {
	const a = draft('PROJ-1', 'Body')
	const t = await start([a])
	t.app.press('D')
	assert.match(t.text(), /Delete #\d+\?/)
	t.app.press('enter')
	await turn()
	assert.deepEqual(t.calls, [])
	t.app.press('D')
	t.app.press('down')
	t.app.press('enter')
	await turn()
	assert.deepEqual(t.calls, [`delete ${a.id}`])
	t.stop()
})

test('editing a draft saves the new text with its schema block kept', async () => {
	const a = draft('PROJ-1', 'Body')
	a.text += '\n\n```json#outbox-linear@1\n{"ticket":"PROJ-1"}\n```'
	const t = await start([a])
	t.app.press('e')
	assert.match(t.text(), /Editing the draft/)
	t.app.type(' more')
	t.app.press('ctrl+s')
	await turn()
	assert.equal(t.calls.length, 1)
	assert.match(t.calls[0], /Body more\n\n```json#outbox-linear@1/)
	assert.equal(t.board.state.mode, 'normal')
	t.stop()
})

test('a reply is typed in the thread and sent with enter', async () => {
	const a = draft('PROJ-1', 'Body')
	const b = draft('PROJ-2', 'Other body')
	const t = await start([a, b])
	t.app.press('r')
	t.app.type('Ship it')
	t.app.press('enter')
	await turn()
	assert.deepEqual(t.calls, [`reply ${a.id} Ship it`])
	assert.match(t.text(), /Ship it/)
	// The keys go back to the list: j moves to the next draft, not down the thread.
	t.app.press('j')
	assert.equal(t.board.state.selectedId, b.id)
	t.stop()
})

test('search narrows the list, and escape clears it', async () => {
	const t = await start([draft('PROJ-1', 'Alpha'), draft('PROJ-2', 'Beta')])
	t.app.press('/')
	t.app.type('PROJ-2')
	assert.match(t.text(), /Inbox 1/)
	t.app.press('escape')
	assert.match(t.text(), /Inbox 2/)
	assert.equal(t.board.state.mode, 'normal')
	t.stop()
})

test('work is grouped by status, filtered, and marked done', async () => {
	const doing = work('PROJ-1', 'doing', 'Build it')
	const t = await start([doing, work('PROJ-2', 'done', 'Shipped it')])
	t.app.press('h')
	t.app.press('j')
	t.app.press('l')
	let screen = t.text()
	assert.match(screen, /In progress/)
	assert.doesNotMatch(screen, /Shipped it/)
	t.app.press('f')
	t.app.press('f')
	assert.match(t.text(), /Shipped it/)
	t.app.press('f')
	t.app.press('f')
	t.app.press('d')
	await turn()
	assert.deepEqual(t.calls, [`status ${doing.id} done`])
	screen = t.text()
	assert.match(screen, /No matching items/)
	t.stop()
})

test('a narrow terminal shows one pane at a time', () => {
	const rect = { x: 0, y: 0, columns: 60, rows: 20 }
	assert.deepEqual(Object.entries(layoutOf(rect, 'list')).filter(([, pane]) => pane).map(([name]) => name), ['list'])
	assert.deepEqual(Object.entries(layoutOf(rect, 'detail')).filter(([, pane]) => pane).map(([name]) => name), ['detail'])
	const wide = layoutOf({ x: 0, y: 0, columns: 140, rows: 40 }, 'list')
	assert.ok(wide.rail && wide.list && wide.detail)
})

test('server-sent events are read by their event name', () => {
	const seen: string[] = []
	const handlers = {
		onEvent: (ev: { cursor: string }) => seen.push(`board ${ev.cursor}`),
		onState: (state: string) => seen.push(`state ${state}`),
		onPanes: (data: { leadPane?: string | null }) => seen.push(`panes ${data.leadPane}`),
	}
	dispatchSse('event: state\ndata: {"state":"live"}', handlers as never)
	dispatchSse('event: board\ndata: {"cursor":"7"}', handlers as never)
	dispatchSse('event: panes\ndata: {"panes":{},"leadPane":"t1"}', handlers as never)
	dispatchSse(': ping', handlers as never)
	dispatchSse('event: board\ndata: not json', handlers as never)
	assert.deepEqual(seen, ['state live', 'board 7', 'panes t1'])
})
