import { marked } from 'marked'
import type { BoardMessage } from './types'

const BLOCK_FENCE = /\n*```json#[a-z0-9-]+@\d+\n[\s\S]*?\n```\s*/g

const CHANNEL_ALIASES: Record<string, string> = {
	'outbox/linear': 'outbox/issues',
	'outbox/gitlab': 'outbox/pr',
	'outbox/slack': 'outbox/chat',
}

export function canonicalChannel(ch: string): string {
	return CHANNEL_ALIASES[ch] ?? ch
}

marked.setOptions({ gfm: true, breaks: true })

export function stripSchemaBlocks(text: string): string {
	return (text ?? '').replace(BLOCK_FENCE, '\n').trim()
}

export function extractSchemaBlocks(text: string): string {
	const matches = (text ?? '').match(/```json#[a-z0-9-]+@\d+\n[\s\S]*?\n```/g)
	return matches ? matches.join('\n\n') : ''
}

export function mergeWithSchemaBlocks(body: string, originalText: string): string {
	const blocks = extractSchemaBlocks(originalText)
	const trimmed = body.trim()
	return blocks ? `${trimmed}\n\n${blocks}` : trimmed
}

export function renderMarkdown(text: string): string {
	const cleaned = stripSchemaBlocks(text)
	const escaped = cleaned.replace(/</g, '&lt;').replace(/>/g, '&gt;')
	return marked.parse(escaped, { async: false }) as string
}

export function titleOf(m: BoardMessage): string {
	const clean = stripSchemaBlocks(m.text)
	const first = clean.split('\n').find((l) => l.trim()) ?? `(message #${m.id})`
	return first.replace(/^#+\s*/, '').replace(/[`*_]/g, '').trim()
}

export function badgeIdOf(m: BoardMessage): string {
	const block = m.blocks?.[0]?.data
	if (typeof block?.ticket === 'string' && block.ticket) return block.ticket
	if (typeof m.labels?.ticket === 'string' && m.labels.ticket) return m.labels.ticket
	if (typeof block?.monitorId === 'string' && block.monitorId) return `DD-${block.monitorId}`
	if (typeof m.labels?.monitor === 'string' && m.labels.monitor) return `DD-${m.labels.monitor}`
	if (typeof block?.channel === 'string' && block.channel) return `#${block.channel}`
	return `#${m.id}`
}

export function issueUrlFor(ticket: string, issueUrlTemplate?: string): string | undefined {
	const id = ticket.trim()
	if (!id || !issueUrlTemplate || /\s/.test(id)) return undefined
	return issueUrlTemplate.replace('{id}', encodeURIComponent(id))
}

export function prUrlFor(ref: string, repoUrl?: string): string | undefined {
	const clean = ref.trim()
	if (!clean) return undefined
	if (/^https?:\/\//i.test(clean)) return clean
	const base = (repoUrl ?? '').trim().replace(/\/+$/, '')
	if (!base) return undefined
	const bang = clean.match(/^!(\d+)$/)
	if (bang) return `${base}/-/merge_requests/${bang[1]}`
	const num = clean.match(/^#?(\d+)$/)
	if (num) return /gitlab/i.test(base) ? `${base}/-/merge_requests/${num[1]}` : `${base}/pull/${num[1]}`
	return undefined
}

export interface PrimaryLinks {
	ticket?: string
	ticketHref?: string
	url?: string
	threadUrl?: string
	repoUrl?: string
	mrRef?: string
	mrHref?: string
	titleHref?: string
}

export function primaryLinkOf(
	m: BoardMessage,
	issueUrlTemplate?: string,
	repoUrls?: Record<string, string>,
): PrimaryLinks {
	const d = m.blocks?.[0]?.data
	const ch = canonicalChannel(m.channel)
	const ticket = typeof d?.ticket === 'string' && d.ticket.trim()
		? d.ticket.trim()
		: typeof m.labels?.ticket === 'string' && m.labels.ticket.trim()
			? m.labels.ticket.trim()
			: undefined
	const url = typeof d?.url === 'string' && /^https?:\/\//i.test(d.url.trim()) ? d.url.trim() : undefined
	const threadUrl = typeof d?.thread === 'string' && /^https?:\/\//i.test(d.thread.trim()) ? d.thread.trim() : undefined
	const isNewIssue = ch === 'outbox/issues' && d?.action === 'issue'
	const ticketHref = ticket && !isNewIssue ? issueUrlFor(ticket, issueUrlTemplate) : undefined
	const rawRepoUrl = typeof d?.repoUrl === 'string' && /^https?:\/\//i.test(d.repoUrl.trim())
		? d.repoUrl.trim().replace(/\/+$/, '')
		: typeof d?.worktree === 'string' && repoUrls?.[d.worktree]
			? repoUrls[d.worktree].replace(/\/+$/, '')
			: undefined
	const title = titleOf(m)
	const explicitMr = typeof d?.mr === 'string' && d.mr.trim() ? d.mr.trim() : undefined
	const bangMatch = title.match(/(?<![A-Za-z0-9/])(!\d+)\b/)
	const hashMatch = ch === 'outbox/pr' && rawRepoUrl && !/gitlab/i.test(rawRepoUrl)
		? title.match(/(?<![A-Za-z0-9/])(#\d+)\b/)
		: null
	const mrRef = explicitMr ?? bangMatch?.[1] ?? hashMatch?.[1]
	const mrHref = (ch === 'outbox/pr' && url) ? url : (mrRef ? prUrlFor(mrRef, rawRepoUrl) : undefined)

	let titleHref: string | undefined
	if (ch === 'outbox/issues') titleHref = url ?? ticketHref
	else if (ch === 'outbox/pr') titleHref = url ?? mrHref
	else if (ch === 'outbox/chat') titleHref = url ?? threadUrl
	else titleHref = url

	return {
		ticket,
		ticketHref,
		url,
		threadUrl,
		repoUrl: rawRepoUrl,
		mrRef,
		mrHref,
		titleHref,
	}
}

export function ageOf(iso: string): string {
	const ms = Date.now() - Date.parse(iso)
	if (Number.isNaN(ms) || ms < 0) return 'now'
	const s = Math.floor(ms / 1000)
	if (s < 60) return `${s}s`
	const m = Math.floor(s / 60)
	if (m < 60) return `${m}m`
	const h = Math.floor(m / 60)
	if (h < 24) return `${h}h`
	return `${Math.floor(h / 24)}d`
}

export function formatBytes(n?: number): string {
	if (!n) return ''
	if (n < 1024) return `${n} B`
	if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
	return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export function authorName(m: BoardMessage): string {
	if (m.author?.name) return m.author.via ? `${m.author.name} via ${m.author.via.name}` : m.author.name
	return m.by?.profile ? `${m.by.profile} via ${m.by.principal.replace(/^local:user:/, '')}` : m.by?.principal?.replace(/^local:user:/, '') ?? 'unknown'
}

export function stateTone(state?: string): string {
	switch (state) {
		case 'blocked':
		case 'waiting': return 'fix'
		case 'ready': return 'question'
		case 'claimed':
		case 'doing': return 'decision'
		case 'completed':
		case 'done': return 'good'
		case 'failed': return 'blocker'
		default: return ''
	}
}
