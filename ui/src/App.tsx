import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Command, CommandEmpty, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandList, CommandShortcut } from '@ui-sdk/react/command'
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { Input } from '@ui-sdk/react/input'
import { Listbox, ListboxGroup, ListboxGroupLabel, ListboxItem } from '@ui-sdk/react/listbox'
import { Resizable, ResizableHandle, ResizablePanel } from '@ui-sdk/react/resizable'
import { SegmentedControl, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import { useShortcut } from '@ui-sdk/react/shortcuts'
import { setWebMcpHandlers, type ComposeViewArgs, type PresentArgs } from './agent'
import { api, subscribeEvents } from './api'
import { DetailPane } from './components/DetailPane'
import { ageOf, authorName, badgeIdOf, canonicalChannel, titleOf } from './format'
import type { BoardMessage, PaneInfo, ThreadSummary } from './types'

type NavView = 'inbox' | 'work' | 'tasks' | 'activity' | `ch:${string}` | `custom:${string}`
type FilterMode = 'open' | 'blocked' | 'done' | 'all'

interface CustomView {
	id: string
	name: string
	channels?: string[]
	tickets?: string[]
	states?: string[]
	query?: string
}

function unwrap(item: ThreadSummary | BoardMessage): BoardMessage {
	return 'message' in item ? item.message : item
}

function mergeNewest(map: Record<string, BoardMessage>, list: BoardMessage[]): Record<string, BoardMessage> {
	let next = map
	for (const m of list) {
		if (!m?.id) continue
		if ((next[m.id]?.version ?? -1) > (m.version ?? 0)) continue
		if (next === map) next = { ...map }
		next[m.id] = m
	}
	return next
}

const DEFAULT_CHANNELS = ['work', 'alerts', 'outbox/issues', 'outbox/pr', 'outbox/chat']

export function App() {
	const [messages, setMessages] = useState<Record<string, BoardMessage>>({})
	const [channels, setChannels] = useState<string[]>(DEFAULT_CHANNELS)
	const [panes, setPanes] = useState<Record<string, PaneInfo>>({})
	const [repoUrls, setRepoUrls] = useState<Record<string, string>>({})
	const [issueUrlTemplate, setIssueUrlTemplate] = useState<string>('')
	const [view, setView] = useState<NavView>('inbox')
	const [filter, setFilter] = useState<FilterMode>('open')
	const [search, setSearch] = useState('')
	const [selectedId, setSelectedId] = useState<string | null>(null)
	const [threadReplies, setThreadReplies] = useState<Record<string, BoardMessage[]>>({})
	const [replyDraft, setReplyDraft] = useState('')
	const [connState, setConnState] = useState('live')
	const [cursor, setCursor] = useState<string | null>(null)
	const [cmdOpen, setCmdOpen] = useState(false)
	const [theme, setTheme] = useState<string>(() => document.documentElement.dataset.theme || 'dark')
	const [focusPane, setFocusPane] = useState<'rail' | 'list'>('list')
	const [editingDraft, setEditingDraft] = useState(false)
	const [leadPane, setLeadPane] = useState<string | null>(null)
	const [pendingDelivery, setPendingDelivery] = useState<Record<string, number>>({})
	const [customViews, setCustomViews] = useState<CustomView[]>(() => {
		try {
			const raw = localStorage.getItem('agent-board-custom-views')
			return raw ? (JSON.parse(raw) as CustomView[]) : []
		} catch {
			return []
		}
	})
	const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null)
	const [clearConfirm, setClearConfirm] = useState<{ ids: string[]; scope?: string } | null>(null)
	const [clearing, setClearing] = useState(false)
	const replyInputRef = useRef<HTMLTextAreaElement | null>(null)
	const searchInputRef = useRef<HTMLInputElement | null>(null)

	const notify = useCallback((text: string, err = false) => {
		setToast({ text, err })
		window.setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 3200)
	}, [])

	const loadSnapshot = useCallback(async () => {
		try {
			const snap = await api.snapshot()
			const all: BoardMessage[] = []
			for (const t of snap.tasks) all.push(unwrap(t))
			for (const a of snap.activity) all.push(unwrap(a))
			for (const list of Object.values(snap.byChannel ?? {})) {
				for (const item of list) all.push(unwrap(item))
			}
			setMessages((cur) => mergeNewest(cur, all))
			const activeChannels = new Set(all.filter((m) => !m.re && !m.deleted && m.channel).map((m) => canonicalChannel(m.channel)))
			const chSet = new Set([
				...DEFAULT_CHANNELS,
				...(snap.channels ?? []).map(canonicalChannel).filter((ch) => activeChannels.has(ch)),
				...activeChannels,
			])
			setChannels([...chSet])
			setPanes(snap.panes ?? {})
			if (snap.repoUrls) setRepoUrls((cur) => ({ ...cur, ...snap.repoUrls }))
			if (snap.leadPane !== undefined) setLeadPane(snap.leadPane ?? null)
			if (snap.config?.issueUrlTemplate) setIssueUrlTemplate(snap.config.issueUrlTemplate)
			if (snap.cursor) setCursor(snap.cursor)
		} catch (e) {
			notify(`Failed to load board: ${(e as Error).message}`, true)
		}
	}, [notify])

	useEffect(() => {
		void loadSnapshot()
	}, [loadSnapshot])

	useEffect(() => {
		const stop = subscribeEvents(
			cursor,
			(ev) => {
				if (ev.message) {
					const m = ev.message
					if (m.re) {
						setThreadReplies((cur) => {
							const list = cur[m.re!] ?? []
							const idx = list.findIndex((x) => x.id === m.id)
							const next = idx >= 0 ? list.map((x, i) => (i === idx ? m : x)) : [...list, m]
							return { ...cur, [m.re!]: next }
						})
						if (m.by?.profile != null) {
							setPendingDelivery((cur) => {
								if (!cur[m.re!]) return cur
								const next = { ...cur }
								delete next[m.re!]
								return next
							})
						}
					} else {
						setMessages((cur) => mergeNewest(cur, [m]))
						if (m.channel && !m.deleted) {
							const ch = canonicalChannel(m.channel)
							setChannels((prev) => (prev.includes(ch) ? prev : [...prev, ch]))
						}
					}
				}
			},
			setConnState,
			(data) => {
				if (data.panes) setPanes(data.panes)
				if (data.leadPane !== undefined) setLeadPane(data.leadPane ?? null)
			},
		)
		return stop
	}, [cursor])

	useEffect(() => {
		if (!selectedId) return
		let active = true
		api.thread(selectedId)
			.then((res) => {
				if (!active) return
				setMessages((cur) => mergeNewest(cur, [res.message]))
				setThreadReplies((cur) => ({ ...cur, [selectedId]: res.replies ?? [] }))
				if (res.panes) setPanes(res.panes)
				if (res.repoUrls) setRepoUrls((cur) => ({ ...cur, ...res.repoUrls }))
				if (res.leadPane !== undefined) setLeadPane(res.leadPane ?? null)
			})
			.catch(() => {})
		return () => { active = false }
	}, [selectedId])

	const roots = useMemo(
		() =>
			Object.values(messages)
				.filter((m) => !m.re && !m.deleted)
				.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
		[messages],
	)

	const blockedItems = useMemo(
		() => roots.filter((m) => m.task?.state === 'blocked'),
		[roots],
	)

	const blockedCount = blockedItems.length

	const clearTarget = useMemo(() => {
		if (view === 'inbox' || view === 'tasks') {
			return { ids: blockedItems.map((m) => m.id), scope: undefined as string | undefined }
		}
		if (view.startsWith('ch:outbox/')) {
			const ch = canonicalChannel(view.slice(3))
			return {
				ids: blockedItems.filter((m) => canonicalChannel(m.channel) === ch).map((m) => m.id),
				scope: `#${ch}`,
			}
		}
		return { ids: [] as string[], scope: undefined as string | undefined }
	}, [blockedItems, view])

	const activeWorkCount = useMemo(
		() => roots.filter((m) => m.channel === 'work' && m.labels?.status !== 'done').length,
		[roots],
	)

	const channelCounts = useMemo(() => {
		const counts: Record<string, number> = {}
		for (const m of roots) {
			const ch = canonicalChannel(m.channel)
			if (ch === 'work') {
				if (m.labels?.status !== 'done') counts[ch] = (counts[ch] ?? 0) + 1
			} else if (ch === 'alerts') {
				counts[ch] = (counts[ch] ?? 0) + 1
			} else if (m.task?.state === 'blocked') {
				counts[ch] = (counts[ch] ?? 0) + 1
			}
		}
		return counts
	}, [roots])

	const visibleItems = useMemo(() => {
		let list = roots
		if (view === 'inbox') {
			list = list.filter((m) => m.task?.state === 'blocked')
		} else if (view === 'work') {
			list = list.filter((m) => m.channel === 'work')
			if (filter === 'open') list = list.filter((m) => m.labels?.status !== 'done')
			else if (filter === 'blocked') list = list.filter((m) => ['blocked', 'waiting'].includes(m.labels?.status ?? ''))
			else if (filter === 'done') list = list.filter((m) => m.labels?.status === 'done')
		} else if (view === 'tasks') {
			list = list.filter((m) => Boolean(m.task))
			if (filter === 'open') list = list.filter((m) => !['completed', 'canceled'].includes(m.task!.state))
			else if (filter === 'blocked') list = list.filter((m) => m.task!.state === 'blocked')
			else if (filter === 'done') list = list.filter((m) => ['completed', 'canceled'].includes(m.task!.state))
		} else if (view.startsWith('custom:')) {
			const cv = customViews.find((c) => c.id === view.slice(7))
			if (cv) {
				if (cv.channels?.length) {
					const chSet = new Set(cv.channels.map((c) => canonicalChannel(c.replace(/^#/, ''))))
					list = list.filter((m) => chSet.has(canonicalChannel(m.channel)))
				}
				if (cv.tickets?.length) {
					const tSet = new Set(cv.tickets.map((t) => t.toUpperCase()))
					list = list.filter((m) => tSet.has(badgeIdOf(m).toUpperCase()) || cv.tickets!.some((t) => m.text.toUpperCase().includes(t.toUpperCase())))
				}
				if (cv.states?.length) {
					const sSet = new Set(cv.states.map((s) => s.toLowerCase()))
					list = list.filter((m) => sSet.has((m.task?.state ?? m.labels?.status ?? '').toLowerCase()))
				}
				if (cv.query?.trim()) {
					const cq = cv.query.trim().toLowerCase()
					list = list.filter((m) => `${m.text} ${m.channel} ${badgeIdOf(m)} ${JSON.stringify(m.labels)}`.toLowerCase().includes(cq))
				}
			}
		} else if (view.startsWith('ch:')) {
			const ch = canonicalChannel(view.slice(3))
			list = list.filter((m) => canonicalChannel(m.channel) === ch)
			if (ch === 'work' && filter !== 'all') {
				if (filter === 'open') list = list.filter((m) => m.labels?.status !== 'done')
				else if (filter === 'blocked') list = list.filter((m) => ['blocked', 'waiting'].includes(m.labels?.status ?? ''))
				else if (filter === 'done') list = list.filter((m) => m.labels?.status === 'done')
			} else if (ch.startsWith('outbox/') && filter !== 'all') {
				if (filter === 'open') list = list.filter((m) => !m.task || !['completed', 'canceled'].includes(m.task.state))
				else if (filter === 'blocked') list = list.filter((m) => m.task?.state === 'blocked')
				else if (filter === 'done') list = list.filter((m) => m.task && ['completed', 'canceled'].includes(m.task.state))
			}
		}
		const q = search.trim().toLowerCase()
		if (q) {
			list = list.filter((m) =>
				`${m.text} ${m.channel} ${badgeIdOf(m)} ${authorName(m)} ${JSON.stringify(m.labels)}`.toLowerCase().includes(q),
			)
		}
		return list
	}, [roots, view, filter, search, customViews])

	useEffect(() => {
		if (!visibleItems.length) {
			if (selectedId !== null) setSelectedId(null)
			return
		}
		if (!selectedId || !visibleItems.some((m) => m.id === selectedId)) {
			setSelectedId(visibleItems[0].id)
		}
	}, [visibleItems, selectedId])

	const selectedRoot = selectedId ? messages[selectedId] ?? null : null

	const toggleTheme = useCallback(() => {
		setTheme((cur) => {
			const next = cur === 'dark' ? 'light' : 'dark'
			document.documentElement.dataset.theme = next
			localStorage.setItem('agent-board-theme', next)
			return next
		})
	}, [])

	const handleEditDraft = useCallback(async (id: string, fullText: string) => {
		try {
			const { message } = await api.edit(id, fullText)
			setMessages((cur) => mergeNewest(cur, [message]))
			notify('Draft saved')
		} catch (e) {
			notify((e as Error).message, true)
			throw e
		}
	}, [notify])

	const markPendingDelivery = useCallback((id: string) => {
		const stamp = Date.now()
		setPendingDelivery((cur) => ({ ...cur, [id]: stamp }))
		window.setTimeout(() => {
			setPendingDelivery((cur) => {
				if (cur[id] !== stamp) return cur
				const next = { ...cur }
				delete next[id]
				return next
			})
		}, 12000)
	}, [])

	const handleApprove = useCallback(async (id: string) => {
		try {
			const { message } = await api.unblock(id)
			setMessages((cur) => mergeNewest(cur, [message]))
			markPendingDelivery(id)
			notify(`Approved #${id}: sent to agent pane`)
		} catch (e) {
			notify((e as Error).message, true)
		}
	}, [notify, markPendingDelivery])

	const handleCancel = useCallback(async (id: string) => {
		try {
			const { message } = await api.cancel(id, 'Canceled by user')
			setMessages((cur) => mergeNewest(cur, [message]))
			notify(`Canceled #${id}`)
		} catch (e) {
			notify((e as Error).message, true)
		}
	}, [notify])

	const handleDelete = useCallback(async (id: string) => {
		try {
			await api.delete(id)
			setMessages((cur) => {
				if (!cur[id]) return cur
				const next = { ...cur }
				next[id] = { ...cur[id], deleted: true }
				return next
			})
			notify(`Deleted #${id}`)
		} catch (e) {
			notify((e as Error).message, true)
		}
	}, [notify])

	const handleClearQueued = useCallback(async () => {
		if (!clearConfirm || !clearConfirm.ids.length || clearing) return
		setClearing(true)
		try {
			const { cleared, failed } = await api.clearQueued(clearConfirm.ids)
			if (cleared.length) {
				setMessages((cur) => {
					const next = { ...cur }
					for (const id of cleared) {
						if (next[id]) next[id] = { ...next[id], deleted: true }
					}
					return next
				})
			}
			setClearConfirm(null)
			if (failed.length) {
				notify(`Cleared ${cleared.length}, failed ${failed.length}`, true)
			} else {
				const n = cleared.length
				notify(`Cleared ${n} queued ${n === 1 ? 'item' : 'items'}`)
			}
		} catch (e) {
			notify((e as Error).message, true)
		} finally {
			setClearing(false)
		}
	}, [clearConfirm, clearing, notify])

	const handleReopen = useCallback(async (id: string) => {
		try {
			const { message } = await api.reopen(id)
			setMessages((cur) => mergeNewest(cur, [message]))
			notify(`Reopened #${id}`)
		} catch (e) {
			notify((e as Error).message, true)
		}
	}, [notify])

	const handleWorkStatus = useCallback(async (id: string, status: string) => {
		try {
			const { message } = await api.setWorkStatus(id, status)
			setMessages((cur) => mergeNewest(cur, [message]))
			notify(status === 'done' ? `Marked #${id} done` : `Marked #${id} ${status}`)
		} catch (e) {
			notify((e as Error).message, true)
		}
	}, [notify])

	const handleReply = useCallback(async (id: string, text: string, attachments?: string[]) => {
		try {
			const { message } = await api.reply(id, text, attachments)
			setThreadReplies((cur) => {
				const list = cur[id] ?? []
				if (list.some((x) => x.id === message.id)) return cur
				return { ...cur, [id]: [...list, message] }
			})
			markPendingDelivery(id)
			notify('Reply sent')
		} catch (e) {
			notify((e as Error).message, true)
		}
	}, [notify, markPendingDelivery])

	const handleFocusPane = useCallback(async (paneId: string) => {
		try {
			await api.focusPane(paneId)
		} catch (e) {
			notify(`Could not focus ${paneId}: ${(e as Error).message}`, true)
		}
	}, [notify])

	const handleUpload = useCallback(async (file: File) => {
		try {
			const { attachment } = await api.upload(file)
			return attachment
		} catch (e) {
			notify(`Upload failed: ${(e as Error).message}`, true)
			throw e
		}
	}, [notify])

	const handleReact = useCallback(async (id: string, emoji: string, remove: boolean) => {
		try {
			await api.react(id, emoji, remove)
			const res = await api.thread(id)
			setMessages((cur) => mergeNewest(cur, [res.message]))
		} catch (e) {
			notify((e as Error).message, true)
		}
	}, [notify])

	const navOrder = useMemo<NavView[]>(
		() => [
			'inbox',
			'work',
			'tasks',
			'activity',
			...customViews.map((c) => `custom:${c.id}` as NavView),
			...channels.map((ch) => `ch:${ch}` as NavView),
		],
		[channels, customViews],
	)

	const moveNav = useCallback((delta: number) => {
		const idx = navOrder.indexOf(view)
		const nextIdx = Math.max(0, Math.min(navOrder.length - 1, (idx < 0 ? 0 : idx) + delta))
		setView(navOrder[nextIdx])
	}, [navOrder, view])

	const moveSelection = useCallback((delta: number) => {
		if (!visibleItems.length) return
		const idx = visibleItems.findIndex((m) => m.id === selectedId)
		const nextIdx = Math.max(0, Math.min(visibleItems.length - 1, (idx < 0 ? 0 : idx) + delta))
		setSelectedId(visibleItems[nextIdx].id)
	}, [visibleItems, selectedId])

	useShortcut('mod+k', (e) => { e.preventDefault(); setCmdOpen((o) => !o) })

	useEffect(() => {
		try { localStorage.setItem('agent-board-custom-views', JSON.stringify(customViews)) } catch {}
	}, [customViews])

	useEffect(() => {
		setWebMcpHandlers({
			getFocus: () => ({
				view,
				selectedId,
				channel: selectedRoot?.channel ?? null,
				ticket: selectedRoot ? badgeIdOf(selectedRoot) : null,
				state: selectedRoot?.task?.state ?? selectedRoot?.labels?.status ?? null,
				editingDraft,
				visibleIds: visibleItems.map((m) => m.id),
				customViews: customViews.map((c) => c.name),
			}),
			present: (args: PresentArgs) => {
				let nextView: NavView = view
				if (args.view) {
					const raw = args.view.replace(/^#/, '')
					nextView = ['inbox', 'work', 'tasks', 'activity'].includes(raw)
						? (raw as NavView)
						: customViews.some((c) => c.id === raw || c.name.toLowerCase() === raw.toLowerCase())
							? (`custom:${customViews.find((c) => c.id === raw || c.name.toLowerCase() === raw.toLowerCase())!.id}` as NavView)
							: (`ch:${canonicalChannel(raw)}` as NavView)
					setView(nextView)
				}
				let target: BoardMessage | undefined
				if (args.id) {
					const cleanId = String(args.id).replace(/^#/, '')
					target = roots.find((m) => m.id === cleanId)
				} else if (args.ticket) {
					const tk = args.ticket.toUpperCase()
					target = roots.find((m) => badgeIdOf(m).toUpperCase() === tk) ?? roots.find((m) => m.text.toUpperCase().includes(tk))
				}
				if (target) {
					if (!args.view) {
						nextView = target.task?.state === 'blocked' ? 'inbox' : (`ch:${canonicalChannel(target.channel)}` as NavView)
						setView(nextView)
					}
					setSearch('')
					setSelectedId(target.id)
					setFocusPane('list')
					if (args.editDraft && target.channel.startsWith('outbox/') && target.task?.state === 'blocked') {
						setEditingDraft(true)
					}
					return { ok: true, selectedId: target.id, view: nextView }
				}
				if (args.view) return { ok: true, selectedId, view: nextView }
				return { ok: false, selectedId, view: nextView, error: 'No matching item found on board' }
			},
			composeView: (args: ComposeViewArgs) => {
				const slug = (args.id || args.name).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'custom'
				if (args.remove) {
					const next = customViews.filter((c) => c.id !== slug && c.name.toLowerCase() !== args.name.toLowerCase())
					setCustomViews(next)
					if (view === `custom:${slug}`) setView('inbox')
					return { ok: true, viewId: slug, customViews: next.map((c) => c.name) }
				}
				const entry: CustomView = {
					id: slug,
					name: args.name,
					channels: args.channels,
					tickets: args.tickets,
					states: args.states,
					query: args.query,
				}
				const exists = customViews.some((c) => c.id === slug)
				const next = exists ? customViews.map((c) => (c.id === slug ? entry : c)) : [...customViews, entry]
				setCustomViews(next)
				setView(`custom:${slug}`)
				setFocusPane('list')
				return { ok: true, viewId: slug, customViews: next.map((c) => c.name) }
			},
		})
	}, [view, selectedId, selectedRoot, editingDraft, visibleItems, customViews, roots])

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (cmdOpen || clearConfirm || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('.lightbox')) return
			if (e.key === 'Escape') {
				if (editingDraft) {
					e.preventDefault()
					setEditingDraft(false)
					return
				}
				if (document.activeElement === searchInputRef.current) {
					e.preventDefault()
					searchInputRef.current?.blur()
					return
				}
			}
			const target = e.target as HTMLElement | null
			if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
				return
			}
			const k = e.key
			if (k === 'e' && selectedRoot?.channel.startsWith('outbox/') && selectedRoot.task?.state === 'blocked') {
				e.preventDefault()
				e.stopPropagation()
				setEditingDraft((v) => !v)
				return
			}
			if (k === 'j' || k === 'k') {
				e.preventDefault()
				e.stopPropagation()
				const delta = k === 'j' ? 1 : -1
				if (focusPane === 'rail' || visibleItems.length === 0) moveNav(delta)
				else moveSelection(delta)
				return
			}
			if (k === 'h') {
				e.preventDefault()
				e.stopPropagation()
				setFocusPane('rail')
				return
			}
			if (k === 'l' || (k === 'Enter' && focusPane === 'rail')) {
				e.preventDefault()
				e.stopPropagation()
				setFocusPane('list')
				return
			}
			if (k === '/') {
				e.preventDefault()
				e.stopPropagation()
				setFocusPane('list')
				searchInputRef.current?.focus()
				return
			}
			if (k === 'a' && selectedRoot?.task?.state === 'blocked') {
				e.preventDefault()
				e.stopPropagation()
				void handleApprove(selectedRoot.id)
				return
			}
			if (k === 'x' && selectedRoot?.task?.state === 'blocked') {
				e.preventDefault()
				e.stopPropagation()
				void handleCancel(selectedRoot.id)
				return
			}
			if (k === 'r' && selectedRoot) {
				e.preventDefault()
				e.stopPropagation()
				replyInputRef.current?.focus()
				return
			}
			if (k === 't') {
				e.preventDefault()
				e.stopPropagation()
				toggleTheme()
			}
		}
		window.addEventListener('keydown', onKeyDown, true)
		return () => window.removeEventListener('keydown', onKeyDown, true)
	}, [cmdOpen, clearConfirm, editingDraft, focusPane, visibleItems.length, moveNav, moveSelection, selectedRoot, handleApprove, handleCancel, toggleTheme])

	const showFilter = view === 'work' || view === 'tasks' || view === 'ch:work' || view.startsWith('ch:outbox/')
	const viewTitle =
		view === 'inbox'
			? 'Inbox'
			: view === 'work'
				? 'My Work'
				: view === 'tasks'
					? 'All tasks'
					: view === 'activity'
						? 'Activity'
						: view.startsWith('custom:')
							? (customViews.find((c) => c.id === view.slice(7))?.name ?? 'Custom view')
							: `#${view.slice(3)}`

	const grouped = useMemo(() => {
		if (view === 'work' || view === 'ch:work') {
			const buckets: Array<{ label: string; statuses: string[] }> = [
				{ label: 'In progress', statuses: ['doing'] },
				{ label: 'Waiting / Blocked', statuses: ['waiting', 'blocked'] },
				{ label: 'Todo', statuses: ['todo'] },
				{ label: 'Done', statuses: ['done'] },
			]
			return buckets
				.map((b) => ({ label: b.label, items: visibleItems.filter((m) => b.statuses.includes(m.labels?.status ?? 'doing')) }))
				.filter((g) => g.items.length > 0)
		}
		if (view === 'activity' || view === 'ch:alerts') {
			return [{ label: view === 'ch:alerts' ? 'Recent alerts' : 'Latest activity', items: visibleItems }]
		}
		const buckets: Array<{ label: string; states: string[] }> = [
			{ label: 'Awaiting approval', states: ['blocked'] },
			{ label: 'Ready / In progress', states: ['ready', 'claimed', 'waiting'] },
			{ label: 'Failed', states: ['failed'] },
			{ label: 'Completed / Canceled', states: ['completed', 'canceled'] },
		]
		const out = buckets
			.map((b) => ({ label: b.label, items: visibleItems.filter((m) => m.task && b.states.includes(m.task.state)) }))
			.filter((g) => g.items.length > 0)
		const nonTasks = visibleItems.filter((m) => !m.task)
		if (nonTasks.length) out.push({ label: 'Threads', items: nonTasks })
		return out
	}, [visibleItems, view])

	return (
		<div className="app-shell">
			<div className="workbench">
				<aside
					className={`rail${focusPane === 'rail' ? ' pane-focused' : ''}`}
					aria-label="Navigation"
					onMouseDown={() => setFocusPane('rail')}
				>
					<div className="rail-head">
						<span className={`brand-mark ${connState}`} title={`Board (${connState})`} aria-label={`Board status: ${connState}`}>
							<svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true">
								<rect x="2.5" y="2.5" width="19" height="19" rx="5" stroke="currentColor" strokeWidth="1.6" opacity="0.9" />
								<rect x="6" y="6.5" width="4.5" height="11" rx="1.5" fill="currentColor" opacity="0.88" />
								<rect x="13" y="6.5" width="5" height="5" rx="1.5" className="brand-accent" />
								<rect x="13" y="13.5" width="5" height="4" rx="1.5" fill="currentColor" opacity="0.38" />
							</svg>
						</span>
						<Button className="icon-btn icon-only" style={{ marginLeft: 'auto' }} onClick={() => setCmdOpen(true)} aria-label="Open command palette" title="Command palette (⌘K)">
							<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
								<circle cx="11" cy="11" r="7" />
								<path d="m20 20-3.5-3.5" />
							</svg>
						</Button>
					</div>

					<Listbox
						className="rail-nav"
						aria-label="Board views and channels"
						value={view}
						onValueChange={(v) => { if (v) setView(v as NavView) }}
					>
						<ListboxGroup>
							<ListboxGroupLabel className="rail-group-label">Views</ListboxGroupLabel>
							<ListboxItem className="rail-item" value="inbox">
								<span>Inbox</span>
								{blockedCount > 0 && <span className="rail-count hot">{blockedCount}</span>}
							</ListboxItem>
							<ListboxItem className="rail-item" value="work">
								<span>My Work</span>
								{activeWorkCount > 0 && <span className="rail-count">{activeWorkCount}</span>}
							</ListboxItem>
							<ListboxItem className="rail-item" value="tasks">
								<span>All tasks</span>
								<span className="rail-count">{roots.filter((m) => m.task).length}</span>
							</ListboxItem>
							<ListboxItem className="rail-item" value="activity">
								<span>Activity</span>
							</ListboxItem>
						</ListboxGroup>

						{customViews.length > 0 && (
							<ListboxGroup>
								<ListboxGroupLabel className="rail-group-label">Composed</ListboxGroupLabel>
								{customViews.map((cv) => (
									<ListboxItem className="rail-item" key={cv.id} value={`custom:${cv.id}`}>
										<span>{cv.name}</span>
									</ListboxItem>
								))}
							</ListboxGroup>
						)}

						<ListboxGroup>
							<ListboxGroupLabel className="rail-group-label">Channels</ListboxGroupLabel>
							{channels.map((ch) => (
								<ListboxItem className="rail-item" key={ch} value={`ch:${ch}`}>
									<span>#{ch}</span>
									{(channelCounts[ch] ?? 0) > 0 && (
										<span className={`rail-count ${ch.startsWith('outbox/') ? 'hot' : ''}`}>
											{channelCounts[ch]}
										</span>
									)}
								</ListboxItem>
							))}
						</ListboxGroup>
					</Listbox>

					<div className="rail-foot">
						<Button className="icon-btn" onClick={() => setCmdOpen(true)} aria-label="Open command palette">
							<span>⌘K</span>
						</Button>
						<Button className="icon-btn" onClick={toggleTheme} aria-label="Toggle color theme">
							{theme === 'dark' ? 'Light' : 'Dark'}
						</Button>
						<a
							href="http://127.0.0.1:4100"
							target="_blank"
							rel="noreferrer"
							className="icon-btn"
							style={{ marginLeft: 'auto', textDecoration: 'none' }}
							title="Open stock Vercel Board inspector"
						>
							vb
						</a>
					</div>
				</aside>

				<Resizable className="main-split" orientation="horizontal">
					<ResizablePanel
						className={`list-pane${focusPane === 'list' ? ' pane-focused' : ''}`}
						defaultSize={36}
						minSize={24}
						maxSize={55}
						onMouseDown={() => setFocusPane('list')}
					>
						<div className="list-head">
							<div className="list-title-row">
								<span className="list-title">{viewTitle}</span>
								<span className="list-sub">{visibleItems.length}</span>
								<div className="list-head-actions">
									{clearTarget.ids.length > 0 && (
										<Button
											className="icon-btn danger"
											onClick={() => setClearConfirm(clearTarget)}
											data-agent-confirm={`Clear ${clearTarget.ids.length} queued ${clearTarget.ids.length === 1 ? 'item' : 'items'}${clearTarget.scope ? ` in ${clearTarget.scope}` : ''}?`}
											aria-label={`Clear ${clearTarget.ids.length} queued ${clearTarget.ids.length === 1 ? 'item' : 'items'}${clearTarget.scope ? ` in ${clearTarget.scope}` : ''}`}
											title={`Wipe all ${clearTarget.ids.length} queued ${clearTarget.ids.length === 1 ? 'item' : 'items'}${clearTarget.scope ? ` in ${clearTarget.scope}` : ''}`}
										>
											Clear
										</Button>
									)}
									<Button
										className="icon-btn icon-only"
										onClick={() => loadSnapshot()}
										aria-label="Refresh board"
										title="Refresh board"
									>
										<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
											<path d="M21 12a9 9 0 1 1-2.64-6.36" />
											<path d="M21 3v6h-6" />
										</svg>
									</Button>
								</div>
							</div>

							<div className="search-wrap">
								<Input
									ref={searchInputRef}
									className="search-input"
									aria-label="Filter items"
									placeholder="Filter by ticket, channel, text..."
									value={search}
									onValueChange={(v) => setSearch(v)}
								/>
								{!search && <kbd className="search-kbd">/</kbd>}
							</div>

							{showFilter && (
								<SegmentedControl
									className="seg"
									aria-label="Task status filter"
									value={filter}
									onValueChange={(v) => { if (v) setFilter(v as FilterMode) }}
								>
									<SegmentedControlItem className="seg-item tone-open" value="open">
										<span className="seg-dot" />Open
									</SegmentedControlItem>
									<SegmentedControlItem className="seg-item tone-blocked" value="blocked">
										<span className="seg-dot" />Blocked
									</SegmentedControlItem>
									<SegmentedControlItem className="seg-item tone-done" value="done">
										<span className="seg-dot" />Done
									</SegmentedControlItem>
									<SegmentedControlItem className="seg-item tone-all" value="all">
										All
									</SegmentedControlItem>
								</SegmentedControl>
							)}
						</div>

						{visibleItems.length === 0 ? (
							<div className="empty-state">
								<b>{view === 'inbox' ? 'Inbox clear' : 'No matching items'}</b>
								<span>
									{view === 'inbox'
										? 'No drafts waiting for your approval right now.'
										: 'Try switching filters or clearing search.'}
								</span>
							</div>
						) : (
							<Listbox
								className="issue-list"
								aria-label="Board items"
								value={selectedId}
								onValueChange={(v) => { if (v) setSelectedId(v) }}
							>
								{grouped.map((g) => (
									<ListboxGroup key={g.label}>
										<ListboxGroupLabel className="group-hdr">
											<span>{g.label}</span>
											<span>{g.items.length}</span>
										</ListboxGroupLabel>
										{g.items.map((m) => {
											const statusKey = m.task?.state ?? m.labels?.status ?? m.labels?.severity ?? ''
											const dotClass = statusKey === 'doing' ? 'ready' : statusKey === 'waiting' ? 'blocked' : statusKey === 'done' ? 'completed' : statusKey
											const cfgAtts = m.blocks?.[0]?.data?.attachments
											const fileCount = Array.isArray(cfgAtts) ? cfgAtts.length : (m.attachments?.length ?? 0)
											return (
												<ListboxItem className="issue-row" key={m.id} value={m.id}>
													<span className={`dot ${dotClass}`} />
													<span className="row-id">{badgeIdOf(m)}</span>
													<div className="row-main">
														<div className="row-title">{titleOf(m)}</div>
														<div className="row-meta">
															<span>#{canonicalChannel(m.channel)}</span>
															<span>·</span>
															<span>{m.by?.profile ?? m.author?.name ?? 'you'}</span>
															{fileCount > 0 && (
																<>
																	<span>·</span>
																	<span>{fileCount} file{fileCount > 1 ? 's' : ''}</span>
																</>
															)}
															<span style={{ marginLeft: 'auto' }}>{ageOf(m.createdAt)}</span>
														</div>
													</div>
												</ListboxItem>
											)
										})}
									</ListboxGroup>
								))}
							</Listbox>
						)}
					</ResizablePanel>

					<ResizableHandle className="split-handle" aria-label="Resize list and detail panes" />

					<ResizablePanel className="detail-pane" defaultSize={64} minSize={40}>
						<DetailPane
							root={selectedRoot}
							replies={selectedId ? threadReplies[selectedId] ?? [] : []}
							panes={panes}
							leadPane={leadPane}
							pendingReply={Boolean(selectedId && pendingDelivery[selectedId])}
							issueUrlTemplate={issueUrlTemplate}
							repoUrls={repoUrls}
							replyDraft={replyDraft}
							onReplyDraftChange={setReplyDraft}
							editingDraft={editingDraft}
							onEditingDraftChange={setEditingDraft}
							onEditDraft={handleEditDraft}
							onApprove={handleApprove}
							onCancel={handleCancel}
							onDelete={handleDelete}
							onReopen={handleReopen}
							onWorkStatus={handleWorkStatus}
							onReply={handleReply}
							onUpload={handleUpload}
							onFocusPane={handleFocusPane}
							onReact={handleReact}
							replyInputRef={replyInputRef}
						/>
					</ResizablePanel>
				</Resizable>
			</div>

			<footer className="keys">
				<span><kbd>h</kbd>/<kbd>l</kbd> pane</span>
				<span><kbd>j</kbd>/<kbd>k</kbd> move</span>
				<span><kbd>/</kbd> search</span>
				<span><kbd>e</kbd> edit draft</span>
				<span><kbd>a</kbd> approve</span>
				<span><kbd>x</kbd> cancel</span>
				<span><kbd>r</kbd> reply</span>
				<span><kbd>⌘K</kbd> command</span>
				<span><kbd>t</kbd> theme</span>
			</footer>

			<Dialog open={cmdOpen} onOpenChange={setCmdOpen}>
				<DialogBackdrop className="backdrop" />
				<DialogContent className="cmd-dialog">
					<DialogTitle style={{ display: 'none' }}>Command palette</DialogTitle>
					<Command aria-label="Command palette">
						<CommandInput className="cmd-input" placeholder="Jump to channel, task, or action..." />
						<CommandList className="cmd-list">
							<CommandEmpty className="cmd-empty">No matching commands.</CommandEmpty>
							<CommandGroup>
								<CommandGroupLabel className="cmd-group-label">Actions</CommandGroupLabel>
								{selectedRoot?.task?.state === 'blocked' && (
									<CommandItem
										className="cmd-item"
										value="approve-selected"
										onSelect={() => { setCmdOpen(false); void handleApprove(selectedRoot.id) }}
									>
										<span>Approve selected (#{selectedRoot.id})</span>
										<CommandShortcut>a</CommandShortcut>
									</CommandItem>
								)}
								{selectedRoot?.channel === 'work' && !selectedRoot.task && selectedRoot.labels?.status !== 'done' && (
									<CommandItem
										className="cmd-item"
										value="mark-work-done"
										onSelect={() => { setCmdOpen(false); void handleWorkStatus(selectedRoot.id, 'done') }}
									>
										<span>Mark work item done (#{selectedRoot.id})</span>
									</CommandItem>
								)}
								{selectedRoot?.task?.state === 'blocked' && (
									<CommandItem
										className="cmd-item"
										value="cancel-selected"
										onSelect={() => { setCmdOpen(false); void handleCancel(selectedRoot.id) }}
									>
										<span>Cancel selected (#{selectedRoot.id})</span>
										<CommandShortcut>x</CommandShortcut>
									</CommandItem>
								)}
								{selectedRoot && (
									<CommandItem
										className="cmd-item"
										value="delete-selected"
										onSelect={() => { setCmdOpen(false); void handleDelete(selectedRoot.id) }}
									>
										<span>Delete selected (#{selectedRoot.id})</span>
									</CommandItem>
								)}
								{blockedCount > 0 && (
									<CommandItem
										className="cmd-item"
										value="clear-queued"
										onSelect={() => {
											setCmdOpen(false)
											setClearConfirm({ ids: blockedItems.map((m) => m.id) })
										}}
									>
										<span>Clear all queued ({blockedCount})</span>
									</CommandItem>
								)}
								<CommandItem
									className="cmd-item"
									value="toggle-theme"
									onSelect={() => { setCmdOpen(false); toggleTheme() }}
								>
									<span>Toggle light / dark theme</span>
									<CommandShortcut>t</CommandShortcut>
								</CommandItem>
								<CommandItem
									className="cmd-item"
									value="refresh-board"
									onSelect={() => { setCmdOpen(false); void loadSnapshot() }}
								>
									<span>Refresh board snapshot</span>
								</CommandItem>
							</CommandGroup>

							<CommandGroup>
								<CommandGroupLabel className="cmd-group-label">Views & Channels</CommandGroupLabel>
								<CommandItem className="cmd-item" value="go-inbox" onSelect={() => { setView('inbox'); setCmdOpen(false) }}>
									<span>Inbox ({blockedCount} pending)</span>
								</CommandItem>
								<CommandItem className="cmd-item" value="go-tasks" onSelect={() => { setView('tasks'); setCmdOpen(false) }}>
									<span>All tasks</span>
								</CommandItem>
								<CommandItem className="cmd-item" value="go-activity" onSelect={() => { setView('activity'); setCmdOpen(false) }}>
									<span>Activity</span>
								</CommandItem>
								{channels.map((ch) => (
									<CommandItem
										key={ch}
										className="cmd-item"
										value={`go-${ch}`}
										onSelect={() => { setView(`ch:${ch}`); setCmdOpen(false) }}
									>
										<span>#{ch}</span>
									</CommandItem>
								))}
							</CommandGroup>
						</CommandList>
					</Command>
				</DialogContent>
			</Dialog>

			<Dialog open={Boolean(clearConfirm)} onOpenChange={(open) => { if (!open && !clearing) setClearConfirm(null) }}>
				<DialogBackdrop className="backdrop" />
				<DialogContent className="confirm-dialog">
					{clearConfirm && (
						<>
							<DialogTitle className="confirm-title">
								Clear {clearConfirm.ids.length} queued {clearConfirm.ids.length === 1 ? 'item' : 'items'}
								{clearConfirm.scope ? ` in ${clearConfirm.scope}` : ''}?
							</DialogTitle>
							<p className="confirm-body">
								This cancels and removes {clearConfirm.ids.length === 1 ? 'this pending draft' : `all ${clearConfirm.ids.length} pending drafts`} from the queue. This cannot be undone.
							</p>
							<div className="confirm-actions">
								<Button className="btn" disabled={clearing} onClick={() => setClearConfirm(null)}>
									Cancel
								</Button>
								<Button
									className="btn danger"
									disabled={clearing}
									data-agent-confirm={`Confirm clearing ${clearConfirm.ids.length} queued ${clearConfirm.ids.length === 1 ? 'item' : 'items'}`}
									onClick={() => void handleClearQueued()}
								>
									{clearing ? 'Clearing...' : clearConfirm.ids.length === 1 ? 'Clear item' : `Clear all (${clearConfirm.ids.length})`}
								</Button>
							</div>
						</>
					)}
				</DialogContent>
			</Dialog>

			{toast && (
				<div className={`toast-bar ${toast.err ? 'err' : ''}`} role="status">
					{toast.text}
				</div>
			)}
		</div>
	)
}
