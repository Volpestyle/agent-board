import { marked } from 'marked'
import type { BoardMessage } from './types'

const BLOCK_FENCE = /\n*```json#[a-z0-9-]+@\d+\n[\s\S]*?\n```\s*/g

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
