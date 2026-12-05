#!/usr/bin/env -S node --no-warnings
import { createHash } from 'node:crypto'
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { basename, extname, join, normalize } from 'node:path'
import { promisify } from 'node:util'
import { board } from '@vercel/board'

const execFileAsync = promisify(execFile)
const PORT = Number(process.env.BOARD_UI_PORT ?? 4101)
const BOARD_URL = (process.env.BOARD_URL ?? 'http://127.0.0.1:4100/api/board').replace(/\/+$/, '')
const LINEAR_WORKSPACE = (process.env.BOARD_LINEAR_WORKSPACE ?? '').trim()
const ISSUE_URL_TEMPLATE = (process.env.BOARD_ISSUE_URL_TEMPLATE ?? (LINEAR_WORKSPACE ? `https://linear.app/${LINEAR_WORKSPACE}/issue/{id}` : '')).trim()
const DIST = process.env.BOARD_UI_DIST ?? new URL('../dist', import.meta.url).pathname
const HC = join(homedir(), '.local/bin/hc')
const HB = join(homedir(), '.local/bin/herdr-browser')
const LEAD = join(homedir(), '.local/state/board/lead')

const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.gif': 'image/gif',
	'.mp4': 'video/mp4',
	'.webm': 'video/webm',
	'.json': 'application/json; charset=utf-8',
	'.log': 'text/plain; charset=utf-8',
	'.txt': 'text/plain; charset=utf-8',
}

let cached = { mtime: 0, client: null }

function localTokenPath() {
	const hash = createHash('sha256').update(BOARD_URL).digest('hex').slice(0, 32)
	const base = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
	return join(base, 'board', 'local', `${hash}.json`)
}

function team() {
	const file = localTokenPath()
	const st = statSync(file)
	if (cached.client && cached.mtime === st.mtimeMs) return cached.client
	const { token } = JSON.parse(readFileSync(file, 'utf8'))
	const client = board({ url: BOARD_URL, token }).as(null)
	cached = { mtime: st.mtimeMs, client }
	return client
}

function parsePanesJson(raw) {
	const data = JSON.parse(raw)
	const out = {}
	for (const t of data.terminals ?? []) {
		out[t.address] = {
			live: t.state === 'live',
			app: t.agent ?? t.status?.app ?? null,
			state: typeof t.status === 'string' ? t.status : t.status?.state ?? t.state ?? null,
			where: t.where ?? null,
			title: t.title ?? t.name ?? null,
		}
	}
	return out
}

function readLeadPane() {
	try {
		return existsSync(LEAD) ? readFileSync(LEAD, 'utf8').trim() || null : null
	} catch {
		return null
	}
}

function livePanes() {
	try {
		const raw = execFileSync(HC, ['ls', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
		return parsePanesJson(raw)
	} catch {
		return {}
	}
}

async function livePanesAsync() {
	try {
		const { stdout } = await execFileAsync(HC, ['ls', '--json'], { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 })
		return parsePanesJson(stdout)
	} catch {
		return {}
	}
}

const repoUrlCache = new Map()

function gitRemoteToHttps(remote) {
	const raw = (remote ?? '').trim()
	if (!raw) return ''
	const scp = raw.match(/^[^@]+@([^:]+):(.+?)(?:\.git)?$/)
	if (scp) return `https://${scp[1]}/${scp[2].replace(/^\/+/, '')}`
	if (/^ssh:\/\//i.test(raw)) {
		try {
			const u = new URL(raw)
			return `https://${u.hostname}${u.pathname.replace(/\.git$/, '')}`
		} catch {
			return ''
		}
	}
	if (/^https?:\/\//i.test(raw)) {
		try {
			const u = new URL(raw)
			return `${u.protocol}//${u.host}${u.pathname.replace(/\.git$/, '')}`
		} catch {
			return ''
		}
	}
	return ''
}

function resolveRepoUrl(worktree) {
	if (!worktree || typeof worktree !== 'string') return ''
	if (repoUrlCache.has(worktree)) return repoUrlCache.get(worktree)
	let resolved = ''
	if (existsSync(worktree)) {
		try {
			const remote = execFileSync('git', ['-C', worktree, 'remote', 'get-url', 'origin'], {
				encoding: 'utf8',
				stdio: ['ignore', 'pipe', 'pipe'],
			}).trim()
			resolved = gitRemoteToHttps(remote)
		} catch {}
	}
	repoUrlCache.set(worktree, resolved)
	return resolved
}

function collectRepoUrls(items) {
	const out = {}
	for (const item of items) {
		const m = item?.message ?? item
		const d = m?.blocks?.[0]?.data
		const wt = typeof d?.worktree === 'string' ? d.worktree : ''
		if (!wt || wt in out) continue
		const u = (typeof d?.repoUrl === 'string' && d.repoUrl) || resolveRepoUrl(wt)
		if (u) out[wt] = u
	}
	return out
}

const sseClients = new Set()
let lastPanesPayload = ''
let panePollTimer = null

async function broadcastPanes(force = false) {
	if (!sseClients.size) return
	const payload = JSON.stringify({ panes: await livePanesAsync(), leadPane: readLeadPane() })
	if (!force && payload === lastPanesPayload) return
	lastPanesPayload = payload
	for (const res of sseClients) {
		try { res.write(`event: panes\ndata: ${payload}\n\n`) } catch {}
	}
}

function ensurePanePolling() {
	if (panePollTimer || !sseClients.size) return
	panePollTimer = setInterval(() => {
		if (!sseClients.size) {
			clearInterval(panePollTimer)
			panePollTimer = null
			return
		}
		void broadcastPanes(false)
	}, 1200)
}

function nudgePanePoll() {
	void broadcastPanes(false)
	setTimeout(() => { void broadcastPanes(false) }, 500)
	setTimeout(() => { void broadcastPanes(false) }, 1400)
}

function readRaw(req, maxBytes = 40 * 1024 * 1024) {
	return new Promise((resolve, reject) => {
		const chunks = []
		let total = 0
		req.on('data', (c) => {
			total += c.length
			if (total > maxBytes) {
				reject(Object.assign(new Error('file too large (max 40 MB)'), { status: 413 }))
				req.destroy()
				return
			}
			chunks.push(c)
		})
		req.on('end', () => resolve(Buffer.concat(chunks)))
		req.on('error', reject)
	})
}

const MAX_INLINE_BYTES = Math.floor(3.8 * 1024 * 1024)

function shrinkIfNeeded(buf, name, contentType) {
	if (buf.length <= MAX_INLINE_BYTES) return { buf, name, type: contentType }
	const ext = extname(name).toLowerCase()
	const isVideo = contentType.startsWith('video/') || ['.mp4', '.mov', '.webm'].includes(ext)
	if (!isVideo) return { buf, name, type: contentType }
	const dir = mkdtempSync(join(tmpdir(), 'board-ui-att-'))
	try {
		const src = join(dir, `in${ext || '.mp4'}`)
		const out = join(dir, `${basename(name, ext) || 'video'}.mp4`)
		writeFileSync(src, buf)
		for (const [scale, crf] of [['scale=-2:720', '24'], ['scale=-2:540', '30']]) {
			try {
				execFileSync('ffmpeg', [
					'-v', 'error', '-y', '-i', src,
					'-vf', scale, '-c:v', 'libx264', '-crf', crf, '-preset', 'veryfast',
					'-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', out,
				], { stdio: 'ignore' })
				if (existsSync(out) && statSync(out).size <= MAX_INLINE_BYTES) {
					return { buf: readFileSync(out), name: basename(out), type: 'video/mp4' }
				}
			} catch {
				break
			}
		}
		return { buf, name, type: contentType }
	} finally {
		try { rmSync(dir, { recursive: true, force: true }) } catch {}
	}
}

function readJson(req) {
	return new Promise((resolve, reject) => {
		let body = ''
		req.on('data', (c) => {
			body += c
			if (body.length > 2_000_000) reject(new Error('body too large'))
		})
		req.on('end', () => {
			if (!body.trim()) return resolve({})
			try { resolve(JSON.parse(body)) } catch (e) { reject(e) }
		})
		req.on('error', reject)
	})
}

function json(res, status, data) {
	const payload = JSON.stringify(data)
	res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
	res.end(payload)
}

function allowedHost(req) {
	const host = (req.headers.host ?? '').toLowerCase()
	return host === `127.0.0.1:${PORT}` || host === `localhost:${PORT}`
}

function allowedWrite(req) {
	const origin = req.headers.origin
	if (!origin) return true
	return origin === `http://127.0.0.1:${PORT}` || origin === `http://localhost:${PORT}`
}

async function handleApi(req, res, url) {
	if (req.method !== 'GET' && !allowedWrite(req)) {
		return json(res, 403, { error: 'cross-origin write refused' })
	}

	const path = url.pathname
	const b = team()

	if (req.method === 'GET' && path === '/ui-api/snapshot') {
		const [me, channelsRes, tasksRes, feedRes] = await Promise.all([
			b.me(),
			b.channels({ limit: 100 }),
			b.tasks.list({ state: 'all', limit: 200 }),
			b.threads({ limit: 80 }),
		])
		const channels = (channelsRes.channels ?? []).map((c) => (typeof c === 'string' ? c : c.path ?? c.channel ?? c.name)).filter(Boolean)
		const channelMap = {}
		await Promise.all(channels.map(async (ch) => {
			try {
				const r = await b.threads({ channel: ch, limit: 60 })
				channelMap[ch] = r.threads ?? []
			} catch {
				channelMap[ch] = []
			}
		}))
		const tasks = tasksRes.tasks ?? tasksRes.threads ?? []
		const activity = feedRes.threads ?? []
		const repoUrls = collectRepoUrls([...tasks, ...activity, ...Object.values(channelMap).flat()])
		return json(res, 200, {
			me,
			channels,
			tasks,
			activity,
			byChannel: channelMap,
			cursor: feedRes.cursor ?? null,
			panes: livePanes(),
			leadPane: readLeadPane(),
			repoUrls,
			config: { issueUrlTemplate: ISSUE_URL_TEMPLATE },
		})
	}

	const threadMatch = path.match(/^\/ui-api\/thread\/([^/]+)$/)
	if (req.method === 'GET' && threadMatch) {
		const data = await b.thread(decodeURIComponent(threadMatch[1]), { limit: 200 })
		return json(res, 200, {
			...data,
			panes: livePanes(),
			leadPane: readLeadPane(),
			repoUrls: collectRepoUrls([data.message]),
		})
	}

	const focusPaneMatch = path.match(/^\/ui-api\/panes\/([^/]+)\/focus$/)
	if (req.method === 'POST' && focusPaneMatch) {
		const paneId = decodeURIComponent(focusPaneMatch[1])
		if (!/^[a-z0-9_-]{1,32}$/i.test(paneId)) return json(res, 400, { error: 'invalid pane id' })
		try {
			await execFileAsync(HB, ['do', 'agent.focus', '--terminal', paneId], { encoding: 'utf8' })
		} catch {
			await execFileAsync(HB, ['do', 'pane.focus', '--terminal', paneId], { encoding: 'utf8' })
		}
		return json(res, 200, { ok: true })
	}

	const attMatch = path.match(/^\/ui-api\/attachments\/([^/]+)$/)
	if ((req.method === 'GET' || req.method === 'HEAD') && attMatch) {
		const id = decodeURIComponent(attMatch[1])
		const file = await b.download(id)
		const headerCt = file.headers?.get?.('content-type')
		const rawType = typeof file.type === 'string' && file.type.includes('/') ? file.type : ''
		const ct = headerCt || rawType || MIME[extname(file.name ?? '').toLowerCase()] || 'application/octet-stream'
		const buf = Buffer.from(await file.arrayBuffer())
		const range = req.headers.range
		if (range) {
			const m = range.match(/^bytes=(\d*)-(\d*)$/)
			if (m) {
				const start = m[1] ? Number(m[1]) : 0
				const end = m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1
				if (start >= 0 && start <= end && start < buf.length) {
					const chunk = buf.subarray(start, end + 1)
					res.writeHead(206, {
						'content-type': ct,
						'content-range': `bytes ${start}-${end}/${buf.length}`,
						'accept-ranges': 'bytes',
						'content-length': chunk.length,
						'cache-control': 'private, max-age=300',
					})
					return res.end(req.method === 'HEAD' ? undefined : chunk)
				}
			}
		}
		res.writeHead(200, {
			'content-type': ct,
			'accept-ranges': 'bytes',
			'content-length': buf.length,
			'cache-control': 'private, max-age=300',
		})
		return res.end(req.method === 'HEAD' ? undefined : buf)
	}

	if (req.method === 'GET' && path === '/ui-api/stream') {
		const after = url.searchParams.get('after') || undefined
		res.writeHead(200, {
			'content-type': 'text/event-stream',
			'cache-control': 'no-cache, no-transform',
			connection: 'keep-alive',
		})
		res.write(`event: state\ndata: ${JSON.stringify({ state: 'live' })}\n\n`)
		sseClients.add(res)
		ensurePanePolling()
		void broadcastPanes(true)
		const ac = new AbortController()
		req.on('close', () => {
			sseClients.delete(res)
			ac.abort()
		})
		const ping = setInterval(() => {
			try { res.write(': ping\n\n') } catch {}
		}, 20000)
		try {
			for await (const ev of b.events({ all: true, ...(after ? { after } : {}) }, {
				signal: ac.signal,
				onState: (state) => {
					try { res.write(`event: state\ndata: ${JSON.stringify({ state })}\n\n`) } catch {}
				},
			})) {
				if (ac.signal.aborted) break
				res.write(`event: board\ndata: ${JSON.stringify(ev)}\n\n`)
			}
		} catch (e) {
			if (!ac.signal.aborted) {
				try { res.write(`event: error\ndata: ${JSON.stringify({ message: e.message })}\n\n`) } catch {}
			}
		} finally {
			clearInterval(ping)
			if (!res.writableEnded) res.end()
		}
		return
	}

	const unblockMatch = path.match(/^\/ui-api\/tasks\/([^/]+)\/unblock$/)
	if (req.method === 'POST' && unblockMatch) {
		const m = await b.tasks.unblock(decodeURIComponent(unblockMatch[1]))
		nudgePanePoll()
		return json(res, 200, { message: m })
	}

	const cancelMatch = path.match(/^\/ui-api\/tasks\/([^/]+)\/cancel$/)
	if (req.method === 'POST' && cancelMatch) {
		const body = await readJson(req)
		const m = await b.tasks.cancel(decodeURIComponent(cancelMatch[1]), body.reason ? String(body.reason) : undefined)
		return json(res, 200, { message: m })
	}

	const reopenMatch = path.match(/^\/ui-api\/tasks\/([^/]+)\/reopen$/)
	if (req.method === 'POST' && reopenMatch) {
		const m = await b.tasks.reopen(decodeURIComponent(reopenMatch[1]))
		return json(res, 200, { message: m })
	}

	if (req.method === 'POST' && path === '/ui-api/attachments') {
		const rawName = decodeURIComponent(String(req.headers['x-file-name'] ?? 'attachment.bin'))
		const safeName = basename(rawName).replace(/[^a-zA-Z0-9._-]+/g, '_') || 'attachment.bin'
		const reqCt = String(req.headers['content-type'] ?? '').split(';')[0].trim()
		const ct = reqCt && reqCt !== 'application/octet-stream' ? reqCt : MIME[extname(safeName).toLowerCase()] || 'application/octet-stream'
		const raw = await readRaw(req)
		if (!raw.length) return json(res, 400, { error: 'empty file' })
		const prepared = shrinkIfNeeded(raw, safeName, ct)
		const att = await b.upload({ data: new Uint8Array(prepared.buf), name: prepared.name, type: prepared.type })
		return json(res, 200, { attachment: att })
	}

	const replyMatch = path.match(/^\/ui-api\/threads\/([^/]+)\/reply$/)
	if (req.method === 'POST' && replyMatch) {
		const body = await readJson(req)
		const text = typeof body.text === 'string' ? body.text : ''
		const attachments = Array.isArray(body.attachments) ? body.attachments.map(String).filter(Boolean) : []
		if (!text.trim() && !attachments.length) return json(res, 400, { error: 'text or attachment required' })
		const input = attachments.length ? { text, attachments } : text
		const m = await b.reply(decodeURIComponent(replyMatch[1]), input)
		nudgePanePoll()
		return json(res, 200, { message: m })
	}

	const reactMatch = path.match(/^\/ui-api\/threads\/([^/]+)\/react$/)
	if (req.method === 'POST' && reactMatch) {
		const body = await readJson(req)
		if (!body.emoji) return json(res, 400, { error: 'emoji required' })
		await b.react(decodeURIComponent(reactMatch[1]), String(body.emoji), { remove: Boolean(body.remove) })
		return json(res, 200, { ok: true })
	}

	const editMatch = path.match(/^\/ui-api\/messages\/([^/]+)\/edit$/)
	if (req.method === 'POST' && editMatch) {
		const body = await readJson(req)
		if (typeof body.text !== 'string' || !body.text.trim()) return json(res, 400, { error: 'text required' })
		const m = await b.edit(decodeURIComponent(editMatch[1]), body.text)
		return json(res, 200, { message: m })
	}

	const workStatusMatch = path.match(/^\/ui-api\/work\/([^/]+)\/status$/)
	if (req.method === 'POST' && workStatusMatch) {
		const id = decodeURIComponent(workStatusMatch[1])
		const body = await readJson(req)
		const status = String(body.status ?? '').toLowerCase()
		if (!['todo', 'doing', 'waiting', 'blocked', 'done'].includes(status)) {
			return json(res, 400, { error: 'invalid work status' })
		}
		const current = await b.thread(id, { limit: 1 })
		const msg = current?.message
		if (!msg) return json(res, 404, { error: 'work item not found' })
		const blockRegex = /```json#work-item@(\d+)\n([\s\S]*?)\n```/
		if (blockRegex.test(msg.text ?? '')) {
			const nextText = msg.text.replace(blockRegex, (full, ver, raw) => {
				try {
					const parsed = JSON.parse(raw)
					parsed.status = status
					return `\`\`\`json#work-item@${ver}\n${JSON.stringify(parsed, null, 2)}\n\`\`\``
				} catch {
					return full
				}
			})
			if (nextText !== msg.text) await b.edit(id, nextText)
		}
		await b.label(id, { set: { status } })
		const updated = await b.thread(id, { limit: 1 })
		return json(res, 200, { message: updated.message })
	}

	const delMatch = path.match(/^\/ui-api\/messages\/([^/]+)\/delete$/)
	if (req.method === 'POST' && delMatch) {
		const id = decodeURIComponent(delMatch[1])
		try {
			await b.tasks.cancel(id, 'Deleted by user')
		} catch {}
		await b.delete(id)
		return json(res, 200, { ok: true })
	}

	if (req.method === 'POST' && path === '/ui-api/tasks/clear') {
		const body = await readJson(req)
		let ids = Array.isArray(body.ids)
			? [...new Set(body.ids.map((x) => String(x).trim()).filter(Boolean))]
			: null
		if (!ids) {
			const tasksRes = await b.tasks.list({ state: 'blocked', limit: 200 })
			const list = tasksRes.tasks ?? tasksRes.threads ?? []
			ids = list
				.map((item) => item?.message ?? item)
				.filter((m) => m?.id && !m.deleted && m.task?.state === 'blocked')
				.map((m) => String(m.id))
		}
		const cleared = []
		const failed = []
		for (const id of ids) {
			try {
				try {
					await b.tasks.cancel(id, 'Cleared by user')
				} catch {}
				await b.delete(id)
				cleared.push(id)
			} catch (e) {
				failed.push({ id, error: e.message ?? String(e) })
			}
		}
		return json(res, 200, { cleared, failed })
	}

	const postMatch = path.match(/^\/ui-api\/channels\/(.+)\/post$/)
	if (req.method === 'POST' && postMatch) {
		const body = await readJson(req)
		if (!body.text || !String(body.text).trim()) return json(res, 400, { error: 'text required' })
		const m = await b.post(decodeURIComponent(postMatch[1]), String(body.text))
		return json(res, 200, { message: m })
	}

	return json(res, 404, { error: 'not found' })
}

function serveStatic(res, pathname) {
	const rel = pathname === '/' ? '/index.html' : pathname
	const safe = normalize(rel).replace(/^(\.\.[/\\])+/, '')
	let target = join(DIST, safe)
	if (!existsSync(target) || statSync(target).isDirectory()) target = join(DIST, 'index.html')
	if (!existsSync(target)) {
		res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' })
		return res.end('Board UI not built yet. Run vite build.')
	}
	const buf = readFileSync(target)
	res.writeHead(200, {
		'content-type': MIME[extname(target).toLowerCase()] || 'application/octet-stream',
		'cache-control': target.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable',
	})
	res.end(buf)
}

const server = createServer(async (req, res) => {
	if (!allowedHost(req)) {
		res.writeHead(421)
		return res.end('misdirected request')
	}
	const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`)
	if (url.pathname.startsWith('/ui-api/')) {
		try {
			await handleApi(req, res, url)
		} catch (e) {
			if (!res.headersSent) json(res, e.status ?? 500, { error: e.message ?? String(e), code: e.code })
		}
		return
	}
	serveStatic(res, url.pathname)
})

server.listen(PORT, '127.0.0.1', () => {
	console.log(`agent-board UI listening on http://127.0.0.1:${PORT} (board: ${BOARD_URL})`)
})
