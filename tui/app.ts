import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defaultTheme, runApp } from 'tui'
import { agentServer } from 'tui/agent'
import { allowAgentStep, createKeys } from './keys.ts'
import { createApi, createBoard } from './store.ts'
import { createView } from './view.ts'

const UI_URL = process.env.BOARD_UI_URL ?? 'http://127.0.0.1:4101'
const HERDR_OPEN = join(homedir(), '.local/bin/herdr-browser-open')

/** Opens a link or a file's URL: in Herdr Browser inside a Herdr pane, else the system's browser. */
function openUrl(url: string) {
	const inHerdr = Boolean(process.env.HC_TERMINAL_ID || process.env.HERDR_BROWSER) && existsSync(HERDR_OPEN)
	const command = inHerdr ? HERDR_OPEN : process.platform === 'darwin' ? 'open' : 'xdg-open'
	const child = spawn(command, [url], { stdio: 'ignore', detached: true })
	child.on('error', (e) => board.notify(`Could not open ${url}: ${e.message}`, true))
	child.unref()
}

// True from the moment an agent's step is let through until the turn of the event loop it runs
// in is over. A person's keys always arrive in a turn of their own.
let agentDriving = false
let app: ReturnType<typeof runApp> | null = null

const board = createBoard({
	api: createApi(UI_URL),
	redraw: () => app?.redraw(),
	openUrl,
	agentDriving: () => agentDriving,
})
const { view, screen } = createView(board)

function quit() {
	board.stop()
	app?.stop()
}

app = runApp({
	view,
	keys: createKeys(board, screen, quit),
	mouse: true,
	theme: { ...defaultTheme, primary: { fg: 4, bold: true }, link: { fg: 4 }, border: { dim: true } },
	agent: agentServer({
		name: 'board',
		allow: (action) => {
			agentDriving = true
			queueMicrotask(() => {
				agentDriving = false
			})
			return allowAgentStep(board.state, action)
		},
	}),
})

if (process.argv[2] !== 'mcp') {
	board.start()
	// Ages on screen move on without any event.
	const tick = setInterval(() => app?.redraw(), 30_000)
	const code = await app.done()
	clearInterval(tick)
	board.stop()
	process.exit(code)
}
