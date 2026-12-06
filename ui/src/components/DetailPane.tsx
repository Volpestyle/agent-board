import { useEffect, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Textarea } from '@ui-sdk/react/textarea'
import { api } from '../api'
import { ageOf, authorName, badgeIdOf, canonicalChannel, formatBytes, mergeWithSchemaBlocks, primaryLinkOf, stateTone, stripSchemaBlocks, titleOf } from '../format'
import { renderMarkdown } from '../markdown'
import type { BoardAttachment, BoardMessage, PaneInfo } from '../types'
import { AttachmentGallery, isMediaAttachment, MediaLightbox } from './AttachmentGallery'

type PendingAttachment = {
	localId: string
	name: string
	type: string
	size: number
	previewUrl?: string
	uploaded?: BoardAttachment
	uploading: boolean
	error?: string
}

interface DetailPaneProps {
	root: BoardMessage | null
	replies: BoardMessage[]
	panes: Record<string, PaneInfo>
	leadPane?: string | null
	pendingReply?: boolean
	issueUrlTemplate?: string
	repoUrls?: Record<string, string>
	replyDraft: string
	onReplyDraftChange: (v: string) => void
	editingDraft: boolean
	onEditingDraftChange: (v: boolean) => void
	onEditDraft: (id: string, fullText: string) => Promise<void>
	onApprove: (id: string) => Promise<void>
	onCancel: (id: string) => Promise<void>
	onDelete: (id: string) => Promise<void>
	onReopen: (id: string) => Promise<void>
	onWorkStatus: (id: string, status: string) => Promise<void>
	onReply: (id: string, text: string, attachments?: string[]) => Promise<void>
	onUpload: (file: File) => Promise<BoardAttachment>
	onFocusPane: (paneId: string) => Promise<void>
	onReact: (id: string, emoji: string, remove: boolean) => Promise<void>
	replyInputRef: React.RefObject<HTMLTextAreaElement | null>
}

function MetadataStrip({
	msg,
	panes,
	leadPane,
	issueUrlTemplate,
	repoUrls,
	onFocusPane,
}: {
	msg: BoardMessage
	panes: Record<string, PaneInfo>
	leadPane?: string | null
	issueUrlTemplate?: string
	repoUrls?: Record<string, string>
	onFocusPane: (paneId: string) => Promise<void>
}) {
	const block = msg.blocks?.[0]
	if (!block?.data) return null
	const d = block.data
	const entries: Array<{ k: string; v: string; href?: string; onClick?: () => void }> = []

	const isIssueOutbox = canonicalChannel(msg.channel) === 'outbox/issues'
	const link = primaryLinkOf(msg, issueUrlTemplate, repoUrls)
	const issueHref = isIssueOutbox ? (link.url ?? link.ticketHref) : link.ticketHref

	if (typeof d.ticket === 'string' && d.ticket) {
		entries.push({ k: 'Issue', v: d.ticket, href: issueHref })
	}
	if (typeof d.status === 'string' && d.status) entries.push({ k: 'Status', v: d.status })
	if (link.mrRef) entries.push({ k: 'PR / MR', v: link.mrRef, href: link.mrHref })
	if (link.threadUrl) {
		entries.push({ k: 'Thread', v: link.threadUrl.replace(/^https?:\/\//i, ''), href: link.threadUrl })
	}
	if (link.url && link.url !== issueHref && link.url !== link.mrHref && link.url !== link.threadUrl) {
		entries.push({ k: 'Link', v: link.url.replace(/^https?:\/\//i, ''), href: link.url })
	}
	if (typeof d.monitorId === 'string' && d.monitorId) {
		entries.push({ k: 'Monitor', v: d.monitorId })
	}
	if (typeof d.action === 'string' && d.action) entries.push({ k: 'Action', v: d.action })
	if (typeof d.severity === 'string' && d.severity) entries.push({ k: 'Severity', v: d.severity })
	if (typeof d.verdict === 'string' && d.verdict) entries.push({ k: 'Verdict', v: d.verdict })
	if (typeof d.repo === 'string' && d.repo) entries.push({ k: 'Repo', v: d.repo, href: link.repoUrl })
	if (typeof d.branch === 'string' && d.branch) {
		entries.push({ k: 'Branch', v: `${d.branch}${d.target ? ` -> ${d.target}` : ''}` })
	}
	if (typeof d.headSha === 'string' && d.headSha) entries.push({ k: 'Verified HEAD', v: d.headSha.slice(0, 10) })
	if (typeof d.channel === 'string' && d.channel) entries.push({ k: 'Channel', v: `#${d.channel}` })
	if (typeof d.mode === 'string' && d.mode) entries.push({ k: 'Mode', v: d.mode })
	if (typeof d.worktree === 'string' && d.worktree) entries.push({ k: 'Worktree', v: d.worktree })
	if (typeof d.pane === 'string' && d.pane) {
		const info = panes[d.pane]
		const fallbackId = !info?.live && leadPane && panes[leadPane]?.live ? leadPane : null
		const focusTarget = info?.live ? d.pane : fallbackId
		const where = info?.live && info.where ? ` · ${info.where}` : ''
		entries.push({
			k: 'Herdr Pane',
			v: info?.live
				? `${d.pane} (${info.app ?? 'live'})${where}`
				: fallbackId
					? `${d.pane} (closed -> ${fallbackId})`
					: `${d.pane} (closed)`,
			onClick: focusTarget ? () => { void onFocusPane(focusTarget) } : undefined,
		})
	}

	if (!entries.length) return null

	return (
		<div className="props-grid">
			{entries.map((e) => (
				<div className="prop-item" key={e.k}>
					<span className="prop-k">{e.k}</span>
					{e.href ? (
						<a className="prop-v" href={e.href} target="_blank" rel="noreferrer" title={e.href}>
							{e.v} ↗
						</a>
					) : e.onClick ? (
						<button type="button" className="prop-v prop-btn" onClick={e.onClick} title={`Focus ${e.v} in Herdr`}>
							{e.v} ↗
						</button>
					) : (
						<span className="prop-v" title={e.v}>{e.v}</span>
					)}
				</div>
			))}
		</div>
	)
}

function DetailTitle({
	root,
	issueUrlTemplate,
	repoUrls,
}: {
	root: BoardMessage
	issueUrlTemplate?: string
	repoUrls?: Record<string, string>
}) {
	const title = titleOf(root)
	const link = primaryLinkOf(root, issueUrlTemplate, repoUrls)

	if (link.titleHref) {
		return (
			<h1 className="detail-title">
				<a className="detail-title-link" href={link.titleHref} target="_blank" rel="noreferrer" title={link.titleHref}>
					{title}
					<span className="ext-arrow" aria-hidden="true"> ↗</span>
				</a>
			</h1>
		)
	}

	const spans: Array<{ start: number; end: number; href: string }> = []
	const tryAddToken = (token?: string, href?: string) => {
		if (!token || !href) return
		const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
		const match = new RegExp(`(?<![A-Za-z0-9-])${escaped}(?![A-Za-z0-9-])`, 'i').exec(title)
		if (!match) return
		const start = match.index
		const end = start + match[0].length
		if (spans.some((s) => start < s.end && end > s.start)) return
		spans.push({ start, end, href })
	}

	tryAddToken(link.mrRef, link.mrHref)
	tryAddToken(link.ticket, link.ticketHref)
	spans.sort((a, b) => a.start - b.start)

	if (!spans.length) return <h1 className="detail-title">{title}</h1>

	const nodes: React.ReactNode[] = []
	let cursor = 0
	for (const s of spans) {
		if (s.start > cursor) nodes.push(title.slice(cursor, s.start))
		nodes.push(
			<a key={s.start} className="detail-title-link" href={s.href} target="_blank" rel="noreferrer" title={s.href}>
				{title.slice(s.start, s.end)}
				<span className="ext-arrow" aria-hidden="true"> ↗</span>
			</a>,
		)
		cursor = s.end
	}
	if (cursor < title.length) nodes.push(title.slice(cursor))

	return <h1 className="detail-title">{nodes}</h1>
}

function effectiveAttachments(root: BoardMessage, replies: BoardMessage[]): BoardAttachment[] {
	const byId = new Map<string, BoardAttachment>()
	for (const a of root.attachments ?? []) byId.set(a.id, a)
	for (const r of replies) {
		for (const a of r.attachments ?? []) byId.set(a.id, a)
	}
	const configured = root.blocks?.[0]?.data?.attachments
	if (Array.isArray(configured)) {
		const resolved = configured
			.map((id) => (typeof id === 'string' ? byId.get(id) : undefined))
			.filter((a): a is BoardAttachment => Boolean(a))
		if (resolved.length || configured.length === 0) return resolved
	}
	if (root.attachments?.length) return root.attachments
	return [...replies].reverse().find((r) => r.attachments?.length)?.attachments ?? []
}

function LinkifiedText({ text }: { text: string }) {
	const parts = text.split(/(https?:\/\/[^\s<>()]+)/g)
	return (
		<>
			{parts.map((part, i) =>
				/^https?:\/\//i.test(part) ? (
					<a key={i} href={part} target="_blank" rel="noreferrer">
						{part}
					</a>
				) : (
					part
				),
			)}
		</>
	)
}

export function DetailPane({
	root,
	replies,
	panes,
	leadPane,
	pendingReply,
	issueUrlTemplate,
	repoUrls,
	replyDraft,
	onReplyDraftChange,
	editingDraft,
	onEditingDraftChange,
	onEditDraft,
	onApprove,
	onCancel,
	onDelete,
	onReopen,
	onWorkStatus,
	onReply,
	onUpload,
	onFocusPane,
	onReact,
	replyInputRef,
}: DetailPaneProps) {
	const [sending, setSending] = useState(false)
	const [savingDraft, setSavingDraft] = useState(false)
	const [draftBody, setDraftBody] = useState('')
	const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([])
	const [dragOver, setDragOver] = useState(false)
	const [lightboxId, setLightboxId] = useState<string | null>(null)
	const scrollRef = useRef<HTMLDivElement>(null)
	const draftInputRef = useRef<HTMLTextAreaElement>(null)
	const fileInputRef = useRef<HTMLInputElement>(null)

	useEffect(() => {
		setDraftBody(root ? stripSchemaBlocks(root.text) : '')
		onEditingDraftChange(false)
	}, [root?.id, root?.revision, onEditingDraftChange])

	useEffect(() => {
		setLightboxId(null)
		setPendingFiles((prev) => {
			for (const p of prev) if (p.previewUrl) URL.revokeObjectURL(p.previewUrl)
			return []
		})
	}, [root?.id])

	useEffect(() => {
		if (editingDraft) {
			window.setTimeout(() => draftInputRef.current?.focus(), 0)
		}
	}, [editingDraft])

	if (!root) {
		return (
			<div className="detail-pane">
				<div className="empty-state">
					<b>Nothing selected</b>
					<span>Pick an approval item or alert from the list, or press ⌘K.</span>
				</div>
			</div>
		)
	}

	const task = root.task
	const state = task?.state
	const isWork = root.channel === 'work' && !task
	const workStatus = isWork ? (root.labels?.status ?? (typeof root.blocks?.[0]?.data?.status === 'string' ? root.blocks[0].data.status : undefined)) : undefined
	const headerState = state ?? workStatus
	const isEditableDraft = root.channel.startsWith('outbox/') && state === 'blocked'
	const cleanOriginal = stripSchemaBlocks(root.text)
	const draftDirty = draftBody.trim() !== cleanOriginal.trim()
	const thumbs = root.reactions?.thumbs_up ?? root.reactions?.['+1'] ?? []
	const iReacted = thumbs.some((a) => !a.includes('+'))
	const blockPane = typeof root.blocks?.[0]?.data?.pane === 'string' ? (root.blocks[0].data.pane as string) : null
	const paneInfo = blockPane ? panes[blockPane] : undefined
	const routedPaneId = paneInfo?.live ? blockPane : (leadPane && panes[leadPane]?.live ? leadPane : null)
	const routedPane = routedPaneId ? panes[routedPaneId] : undefined
	const isRoutedFallback = Boolean(routedPaneId && routedPaneId !== blockPane)
	const isAgentWorking = Boolean(routedPane?.live && routedPane.state === 'working')

	async function saveDraftOnly() {
		if (!root || !draftBody.trim() || savingDraft) return
		setSavingDraft(true)
		try {
			await onEditDraft(root.id, mergeWithSchemaBlocks(draftBody, root.text))
			onEditingDraftChange(false)
		} finally {
			setSavingDraft(false)
		}
	}

	async function approveWithDraft() {
		if (!root || savingDraft) return
		if (isEditableDraft && draftDirty && draftBody.trim()) {
			setSavingDraft(true)
			try {
				await onEditDraft(root.id, mergeWithSchemaBlocks(draftBody, root.text))
				onEditingDraftChange(false)
			} finally {
				setSavingDraft(false)
			}
		}
		await onApprove(root.id)
	}

	async function queueFiles(fileList: FileList | File[]) {
		const files = Array.from(fileList).filter((f) => f && f.size > 0)
		if (!files.length) return
		for (const rawFile of files) {
			const extFromType = rawFile.type?.startsWith('image/') ? `.${rawFile.type.split('/')[1].replace('jpeg', 'jpg')}` : ''
			const needsName = !rawFile.name || rawFile.name === 'image.png' || rawFile.name === 'blob'
			const name = needsName ? `pasted-${Date.now().toString(36)}${extFromType || '.png'}` : rawFile.name
			const file = needsName ? new File([rawFile], name, { type: rawFile.type || 'image/png' }) : rawFile
			const localId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
			const previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined
			setPendingFiles((cur) => [...cur, { localId, name: file.name, type: file.type, size: file.size, previewUrl, uploading: true }])
			try {
				const uploaded = await onUpload(file)
				setPendingFiles((cur) =>
					cur.map((item) => (item.localId === localId ? { ...item, uploaded, uploading: false, name: uploaded.name, size: uploaded.size ?? item.size } : item)),
				)
			} catch (e) {
				setPendingFiles((cur) =>
					cur.map((item) => (item.localId === localId ? { ...item, uploading: false, error: (e as Error).message } : item)),
				)
			}
		}
	}

	function removePendingFile(localId: string) {
		setPendingFiles((cur) => {
			const target = cur.find((x) => x.localId === localId)
			if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl)
			return cur.filter((x) => x.localId !== localId)
		})
	}

	function handleComposerPaste(e: React.ClipboardEvent) {
		const items = Array.from(e.clipboardData?.items ?? [])
		const pastedFiles = items
			.filter((it) => it.kind === 'file')
			.map((it) => it.getAsFile())
			.filter((f): f is File => Boolean(f))
		if (pastedFiles.length > 0) {
			e.preventDefault()
			void queueFiles(pastedFiles)
		}
	}

	function handleComposerDrop(e: React.DragEvent) {
		e.preventDefault()
		setDragOver(false)
		if (e.dataTransfer?.files?.length) {
			void queueFiles(e.dataTransfer.files)
		}
	}

	const uploadingAny = pendingFiles.some((f) => f.uploading)
	const uploadedIds = pendingFiles.map((f) => f.uploaded?.id).filter((x): x is string => Boolean(x))
	const canSendReply = Boolean(root) && !sending && !uploadingAny && (Boolean(replyDraft.trim()) || uploadedIds.length > 0)

	async function sendReply() {
		if (!root || !canSendReply) return
		setSending(true)
		try {
			await onReply(root.id, replyDraft.trim(), uploadedIds)
			onReplyDraftChange('')
			setPendingFiles((prev) => {
				for (const p of prev) if (p.previewUrl) URL.revokeObjectURL(p.previewUrl)
				return []
			})
		} finally {
			setSending(false)
		}
	}

	const badgeId = badgeIdOf(root)
	const link = primaryLinkOf(root, issueUrlTemplate, repoUrls)
	const isIssueOutbox = canonicalChannel(root.channel) === 'outbox/issues'
	const badgeHref = link.ticket && badgeId === link.ticket
		? (isIssueOutbox ? (link.url ?? link.ticketHref) : link.ticketHref)
		: undefined
	const topAttachments = effectiveAttachments(root, replies)
	const seenMedia = new Set<string>()
	const allIssueMedia: BoardAttachment[] = []
	for (const a of [...topAttachments, ...replies.flatMap((r) => r.attachments ?? [])]) {
		if (isMediaAttachment(a) && !seenMedia.has(a.id)) {
			seenMedia.add(a.id)
			allIssueMedia.push(a)
		}
	}

	return (
		<div className="detail-pane" aria-label="Item detail">
			<div className="detail-head">
				<span className="mono" style={{ fontSize: 12.5, color: 'var(--soft)' }}>
					#{canonicalChannel(root.channel)}
				</span>
				<span style={{ color: 'var(--faint)' }}>/</span>
				{badgeHref ? (
					<a className="pill pill-link" href={badgeHref} target="_blank" rel="noreferrer" title={badgeHref}>
						{badgeId} ↗
					</a>
				) : (
					<span className="pill">{badgeId}</span>
				)}
				{headerState && <span className={`pill ${stateTone(headerState)}`}>{headerState}</span>}
				{blockPane && (
					routedPaneId ? (
						<button
							type="button"
							className={`pill pane-btn ${isAgentWorking ? 'decision' : paneInfo?.live ? 'good' : ''}`}
							onClick={() => { void onFocusPane(routedPaneId) }}
							title={`Focus ${routedPaneId}${routedPane?.where ? ` (${routedPane.where})` : ''} in Herdr`}
						>
							<span className={`live-dot ${isAgentWorking ? 'working' : paneInfo?.live ? '' : 'offline'}`} />
							{isRoutedFallback ? `${blockPane} -> ${routedPaneId}` : blockPane}
							{isAgentWorking ? ' · working' : ''}
						</button>
					) : (
						<span className="pill">
							<span className="live-dot offline" />
							{blockPane}
						</span>
					)
				)}

				<div className="detail-actions">
					<Button
						className="btn"
						aria-label="Toggle thumbs up reaction"
						onClick={() => onReact(root.id, 'thumbs_up', iReacted)}
					>
						👍 {thumbs.length > 0 ? thumbs.length : ''}
					</Button>

					{state === 'blocked' && (
						<>
							{isEditableDraft && (
								<Button
									className="btn"
									onClick={() => onEditingDraftChange(!editingDraft)}
									aria-label={editingDraft ? 'Preview draft' : 'Edit draft'}
								>
									{editingDraft ? 'Preview' : 'Edit'} <kbd>e</kbd>
								</Button>
							)}
							<Button
								className="btn danger"
								data-agent-confirm={`Cancel task #${root.id} (${titleOf(root)})?`}
								onClick={() => onCancel(root.id)}
							>
								Cancel <kbd>x</kbd>
							</Button>
							<Button
								className="btn approve"
								data-agent-confirm={`Approve and unblock task #${root.id} (${titleOf(root)})?`}
								onClick={() => approveWithDraft()}
							>
								{draftDirty ? 'Save & Approve' : 'Approve'} <kbd>a</kbd>
							</Button>
						</>
					)}

					{state === 'failed' && (
						<Button className="btn" onClick={() => onReopen(root.id)}>
							Reopen
						</Button>
					)}

					{isWork && workStatus !== 'done' && (
						<Button className="btn approve" onClick={() => onWorkStatus(root.id, 'done')}>
							Mark done
						</Button>
					)}

					{isWork && workStatus === 'done' && (
						<Button className="btn" onClick={() => onWorkStatus(root.id, 'doing')}>
							Reopen
						</Button>
					)}

					<Button
						className="btn danger icon-only-btn"
						aria-label={`Delete item #${root.id}`}
						title="Delete item"
						data-agent-confirm={`Delete item #${root.id} (${titleOf(root)})?`}
						onClick={() => onDelete(root.id)}
					>
						<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
							<path d="M3 6h18" />
							<path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
							<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
						</svg>
					</Button>
				</div>
			</div>

			<div className="detail-scroll" ref={scrollRef}>
				<div className="detail-inner">
					<DetailTitle root={root} issueUrlTemplate={issueUrlTemplate} repoUrls={repoUrls} />
					<div className="detail-byline">
						<span>{authorName(root)}</span>
						<span>·</span>
						<span>{ageOf(root.createdAt)} ago</span>
						{root.editedAt && (
							<>
								<span>·</span>
								<span style={{ color: 'var(--soft)' }}>edited</span>
							</>
						)}
						<span>·</span>
						<span className="mono">id #{root.id}</span>
					</div>

					{state === 'blocked' && task?.blocked?.reason && (
						<div className="hold-banner">
							<span className="dot blocked" />
							<span>
								<strong>Draft awaiting confirmation:</strong> {task.blocked.reason}
							</span>
						</div>
					)}

					{state === 'completed' && task?.result && (
						<div className="done-banner">
							<strong>Completed:</strong> <LinkifiedText text={task.result} />
						</div>
					)}

					{state === 'failed' && task?.reason && (
						<div className="hold-banner" style={{ borderColor: 'var(--blocker)' }}>
							<span className="dot failed" />
							<span>
								<strong>Failed:</strong> {task.reason}
							</span>
						</div>
					)}

					<MetadataStrip
						msg={root}
						panes={panes}
						leadPane={leadPane}
						issueUrlTemplate={issueUrlTemplate}
						repoUrls={repoUrls}
						onFocusPane={onFocusPane}
					/>

					{isEditableDraft ? (
						<div className={`draft-surface${editingDraft ? ' editing' : ''}`}>
							<div className="draft-bar">
								<span className="draft-tag">Draft copy</span>
								{draftDirty && <span className="draft-dirty">unsaved edits</span>}
								<div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
									{editingDraft ? (
										<>
											<Button
												className="icon-btn"
												onClick={() => {
													setDraftBody(cleanOriginal)
													onEditingDraftChange(false)
												}}
											>
												Discard
											</Button>
											<Button
												className="btn"
												disabled={!draftDirty || !draftBody.trim() || savingDraft}
												onClick={() => saveDraftOnly()}
											>
												Save draft
											</Button>
										</>
									) : (
										<Button className="icon-btn" onClick={() => onEditingDraftChange(true)}>
											Edit inline <kbd>e</kbd>
										</Button>
									)}
								</div>
							</div>

							{editingDraft ? (
								<div className="draft-editor">
									<Textarea
										ref={draftInputRef}
										aria-label="Edit draft copy"
										value={draftBody}
										onValueChange={(v) => setDraftBody(v)}
										autoResize
										submitShortcut="mod+enter"
										onSubmit={() => { void saveDraftOnly() }}
									/>
									<div className="draft-hint">
										<span>Press ⌘↵ to save draft, Esc to cancel editing, or Save & Approve to publish immediately.</span>
									</div>
								</div>
							) : (
								<div
									className="md draft-preview"
									onDoubleClick={() => onEditingDraftChange(true)}
									title="Double-click or press e to edit draft"
									dangerouslySetInnerHTML={{ __html: renderMarkdown(root.text) }}
								/>
							)}
						</div>
					) : (
						<div
							className="md"
							dangerouslySetInnerHTML={{ __html: renderMarkdown(root.text) }}
						/>
					)}

					<AttachmentGallery
						attachments={topAttachments}
						onOpenMedia={(att) => setLightboxId(att.id)}
					/>

					<div className="replies">
						<div className="att-label">
							Thread ({replies.length})
						</div>

						{replies.map((r) => (
							<div className="reply-card" key={r.id}>
								<div className="reply-head">
									<b>{authorName(r)}</b>
									<span>{ageOf(r.createdAt)} ago</span>
									<span className="mono" style={{ marginLeft: 'auto' }}>#{r.id}</span>
								</div>
								<div
									className="md"
									dangerouslySetInnerHTML={{ __html: renderMarkdown(r.text) }}
								/>
								<AttachmentGallery
									attachments={r.attachments}
									onOpenMedia={(att) => setLightboxId(att.id)}
								/>
							</div>
						))}

						{(isAgentWorking || (pendingReply && routedPaneId)) && routedPaneId && (
							<div className="agent-activity-bar">
								<span className="live-dot working" />
								<span className="agent-activity-text">
									{isAgentWorking ? (
										<>
											<strong>{routedPane?.app ?? 'Agent'}</strong> is working in{' '}
											<span className="mono">{routedPaneId}</span>
											{routedPane?.where ? ` (${routedPane.where})` : ''}
										</>
									) : (
										<>
											Sent to <span className="mono">{routedPaneId}</span>
											{routedPane?.app ? ` (${routedPane.app})` : ''}
											{routedPane?.where ? ` · ${routedPane.where}` : ''}, waiting for agent...
										</>
									)}
								</span>
								<button
									type="button"
									className="pane-link"
									onClick={() => { void onFocusPane(routedPaneId) }}
								>
									Focus pane ↗
								</button>
							</div>
						)}

						<div
							className={`composer${dragOver ? ' drag-over' : ''}`}
							onPaste={handleComposerPaste}
							onDragOver={(e) => {
								if (e.dataTransfer?.types?.includes('Files')) {
									e.preventDefault()
									setDragOver(true)
								}
							}}
							onDragLeave={(e) => {
								if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
							}}
							onDrop={handleComposerDrop}
						>
							<Textarea
								ref={replyInputRef}
								aria-label="Reply to thread"
								placeholder="Reply to thread, paste screenshots (⌘V), or drop files..."
								value={replyDraft}
								onValueChange={(v) => onReplyDraftChange(v)}
								autoResize
								submitShortcut="mod+enter"
								onSubmit={() => { void sendReply() }}
							/>
							{pendingFiles.length > 0 && (
								<div className="composer-att-row">
									{pendingFiles.map((f) => (
										<div className={`composer-att-chip${f.error ? ' error' : ''}`} key={f.localId} title={f.error || f.name}>
											{(f.previewUrl || (f.uploaded && f.type.startsWith('image/'))) && (
												<img
													className="composer-att-thumb"
													src={f.previewUrl ?? api.attachmentUrl(f.uploaded!.id)}
													alt={f.name}
												/>
											)}
											<span className="composer-att-name">{f.name}</span>
											<span className="composer-att-meta">
												{f.uploading ? 'uploading...' : f.error ? 'failed' : formatBytes(f.size)}
											</span>
											<button
												type="button"
												className="composer-att-remove"
												aria-label={`Remove ${f.name}`}
												onClick={() => removePendingFile(f.localId)}
											>
												×
											</button>
										</div>
									))}
								</div>
							)}
							<input
								ref={fileInputRef}
								type="file"
								multiple
								style={{ display: 'none' }}
								onChange={(e) => {
									if (e.target.files?.length) void queueFiles(e.target.files)
									e.target.value = ''
								}}
							/>
							<div className="composer-foot">
								<span>
									{routedPaneId ? (
										<>
											Replies route to{' '}
											<button
												type="button"
												className="pane-link inline"
												onClick={() => { void onFocusPane(routedPaneId) }}
												title={`Focus ${routedPaneId} in Herdr`}
											>
												{isRoutedFallback ? `lead pane ${routedPaneId}` : `pane ${routedPaneId}`}
												{routedPane?.where ? ` (${routedPane.where})` : ''} ↗
											</button>
										</>
									) : (
										'No live agent or lead pane (run `board lead` in a pane)'
									)}
								</span>
								<div className="composer-actions">
									<Button
										className="icon-btn"
										aria-label="Attach files"
										onClick={() => fileInputRef.current?.click()}
									>
										Attach
									</Button>
									<Button
										className="btn"
										disabled={!canSendReply}
										onClick={() => sendReply()}
									>
										{uploadingAny ? 'Uploading...' : 'Send'} <kbd>⌘↵</kbd>
									</Button>
								</div>
							</div>
						</div>
					</div>
				</div>
			</div>
			<MediaLightbox
				items={allIssueMedia}
				activeId={lightboxId}
				onSelect={setLightboxId}
				onClose={() => setLightboxId(null)}
			/>
		</div>
	)
}
