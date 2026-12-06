import { type Frame, type Key, matchesShortcut, type Rect } from 'tui'
import type { AgentAction } from 'tui/agent'
import { stripSchemaBlocks } from '../ui/src/format.ts'
import { type Board, FILTERS, type Pane, selectedOf, showsFilter, type State } from './store.ts'
import type { Screen } from './view.ts'

const PANES: Pane[] = ['rail', 'list', 'detail']

/**
 * What an AI agent may do through `board tui mcp`: look around, search, reply and edit, as it can
 * with the `board` command. Approving, canceling, deleting and clearing stay a person's, like the
 * web UI's confirm-guarded buttons, so an agent can never approve its own draft.
 */
export function allowAgentStep(state: State, action: AgentAction): boolean {
	if (state.confirm) return false
	if (action.component === 'dialog' || action.ref === 'confirm-choice') return false
	if (action.action !== 'press' && action.action !== 'type') return true
	if (state.mode !== 'normal') return true
	const keys = action.action === 'type' ? [...action.args.join('')] : action.args
	return !keys.some((shortcut) => {
		const parts = shortcut.split('+')
		const name = parts[parts.length - 1] || '+'
		const shifted = parts.length > 1 && parts.includes('shift')
		return name === 'a' || name === 'A' || name === 'x' || name === 'X' || name === 'D' || name === 'C' || (shifted && (name === 'd' || name === 'c'))
	})
}

function inside(rect: Rect | null, x: number, y: number) {
	return rect !== null && x >= rect.x && x < rect.x + rect.columns && y >= rect.y && y < rect.y + rect.rows
}

export function createKeys(board: Board, screen: Screen, quit: () => void) {
	const { state } = board

	function scrollDetail(delta: number) {
		const max = Math.max(0, screen.detailTotal - screen.detailRows)
		state.detailOffset = Math.max(0, Math.min(max, state.detailOffset + delta))
	}

	function movePane(delta: number) {
		const at = PANES.indexOf(state.focus)
		state.focus = PANES[Math.max(0, Math.min(PANES.length - 1, at + delta))]
	}

	function move(delta: number) {
		if (state.focus === 'rail') board.moveView(delta)
		else if (state.focus === 'list') board.moveSelection(delta)
		else scrollDetail(delta)
	}

	function edge(last: boolean) {
		if (state.focus === 'rail') board.moveView(last ? 999 : -999)
		else if (state.focus === 'list') board.selectEdge(last)
		else scrollDetail(last ? Number.MAX_SAFE_INTEGER : -Number.MAX_SAFE_INTEGER)
	}

	function mouse(key: Key) {
		const at = key.mouse
		if (!at) return false
		const { rail, list, detail } = screen.layout
		const over: Pane | null = inside(detail, at.x, at.y) ? 'detail' : inside(list, at.x, at.y) ? 'list' : inside(rail, at.x, at.y) ? 'rail' : null
		if (!over) return false
		if (at.action === 'scroll-up' || at.action === 'scroll-down') {
			const delta = at.action === 'scroll-down' ? 1 : -1
			if (over === 'detail') scrollDetail(delta * 3)
			else if (over === 'list') board.moveSelection(delta)
			else board.moveView(delta)
			return true
		}
		if (at.action === 'press' && at.button === 'left' && state.mode === 'normal') {
			state.focus = over
			return true
		}
		return false
	}

	return function keys(key: Key, frame: Frame): boolean {
		if (key.mouse) return mouse(key)
		if (matchesShortcut(key, 'ctrl+c')) {
			quit()
			return true
		}

		if (state.mode === 'search') {
			if (key.name === 'escape') {
				state.mode = 'normal'
				board.setSearch('')
				return true
			}
			if (key.name === 'up' || key.name === 'down') {
				board.moveSelection(key.name === 'down' ? 1 : -1)
				return true
			}
			return false
		}
		if (state.mode === 'reply') {
			if (key.name !== 'escape') return false
			state.mode = 'normal'
			return true
		}
		if (state.mode === 'edit') {
			if (key.name === 'escape') {
				board.discardEdit()
				return true
			}
			if (matchesShortcut(key, 'ctrl+s')) {
				board.saveEdit()
				return true
			}
			return false
		}

		switch (key.name) {
			case 'up':
				move(-1)
				return true
			case 'down':
				move(1)
				return true
			case 'left':
				movePane(-1)
				return true
			case 'right':
				movePane(1)
				return true
			case 'tab':
				movePane(key.shift ? -1 : 1)
				return true
			case 'enter':
				if (state.focus !== 'detail') movePane(1)
				return true
			case 'home':
				edge(false)
				return true
			case 'end':
				edge(true)
				return true
			case 'pageup':
				scrollDetail(-Math.max(1, screen.detailRows - 2))
				return true
			case 'pagedown':
				scrollDetail(Math.max(1, screen.detailRows - 2))
				return true
			case 'escape':
				if (!state.search) return false
				board.setSearch('')
				return true
		}
		if (key.name !== 'char' || key.alt) return false
		if (key.ctrl) {
			if (key.base === 'd' || key.base === 'u') {
				scrollDetail((key.base === 'd' ? 1 : -1) * Math.max(1, Math.floor(screen.detailRows / 2)))
				return true
			}
			return false
		}

		const m = selectedOf(state)
		switch (key.text) {
			case 'q':
				quit()
				return true
			case '?':
				state.help = true
				return true
			case 'j':
				move(1)
				return true
			case 'k':
				move(-1)
				return true
			case 'h':
				movePane(-1)
				return true
			case 'l':
				movePane(1)
				return true
			case 'g':
				edge(false)
				return true
			case 'G':
				edge(true)
				return true
			case ' ':
				scrollDetail(Math.max(1, screen.detailRows - 2))
				return true
			case 'b':
				scrollDetail(-Math.max(1, screen.detailRows - 2))
				return true
			case '/':
				state.mode = 'search'
				state.focus = 'list'
				return true
			case 'f':
				if (showsFilter(state.view)) board.setFilter(FILTERS[(FILTERS.indexOf(state.filter) + 1) % FILTERS.length])
				return true
			case 'r':
				board.startReply()
				return true
			case 'e':
				board.startEdit()
				return true
			case 'd':
				board.markDone()
				return true
			case 'u':
				board.reopen()
				return true
			case 'o':
				board.showOpenTargets()
				return true
			case 'p':
				board.focusAgentPane()
				return true
			case '+':
				board.react()
				return true
			case 'R':
				void board.refresh()
				return true
			case 'y':
				if (m) {
					frame.copy(stripSchemaBlocks(m.text))
					board.notify('Copied the text')
				}
				return true
		}

		// What changes the board for good takes a key pressed on its own, never one inside a paste.
		if (!key.alone) return false
		switch (key.text) {
			case 'a':
				board.approve()
				return true
			case 'x':
				board.cancelTask()
				return true
			case 'D':
				board.askDelete()
				return true
			case 'C':
				board.askClear()
				return true
		}
		return false
	}
}
