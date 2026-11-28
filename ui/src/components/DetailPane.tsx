import { useEffect, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Textarea } from '@ui-sdk/react/textarea'
import { ageOf, authorName, badgeIdOf, mergeWithSchemaBlocks, renderMarkdown, stateTone, stripSchemaBlocks, titleOf } from '../format'
import type { BoardMessage, PaneInfo } from '../types'
import { AttachmentGallery } from './AttachmentGallery'

interface DetailPaneProps {
	root: BoardMessage | null
	replies: BoardMessage[]
	panes: Record<string, PaneInfo>
	issueUrlTemplate?: string
	replyDraft: string
	onReplyDraftChange: (v: string) => void
	editingDraft: boolean
	onEditingDraftChange: (v: boolean) => void
	onEditDraft: (id: string, fullText: string) => Promise<void>
	onApprove: (id: string) => Promise<void>
	onCancel: (id: string) => Promise<void>
	onReopen: (id: string) => Promise<void>
	onWorkStatus: (id: string, status: string) => Promise<void>
	onReply: (id: string, text: string) => Promise<void>
	onReact: (id: string, emoji: string, remove: boolean) => Promise<void>
	replyInputRef: React.RefObject<HTMLTextAreaElement | null>
}

function MetadataStrip({ msg, panes, issueUrlTemplate }: { msg: BoardMessage; panes: Record<string, PaneInfo>; issueUrlTemplate?: string }) {
	const block = msg.blocks?.[0]
	if (!block?.data) return null
	const d = block.data
	const entries: Array<{ k: string; v: string; href?: string }> = []

	if (typeof d.ticket === 'string' && d.ticket) {
		const href = typeof d.url === 'string' && d.url
			? d.url
			: issueUrlTemplate
				? issueUrlTemplate.replace('{id}', encodeURIComponent(d.ticket))
				: undefined
		entries.push({ k: 'Issue', v: d.ticket, href })
	}
	if (typeof d.status === 'string' && d.status) entries.push({ k: 'Status', v: d.status })
	if (typeof d.mr === 'string' && d.mr) entries.push({ k: 'PR / MR', v: d.mr })
	if (typeof d.url === 'string' && d.url && !d.ticket) entries.push({ k: 'Link', v: d.url, href: d.url })
	if (typeof d.monitorId === 'string' && d.monitorId) {
		entries.push({ k: 'Monitor', v: d.monitorId })
	}
	if (typeof d.action === 'string' && d.action) entries.push({ k: 'Action', v: d.action })
	if (typeof d.severity === 'string' && d.severity) entries.push({ k: 'Severity', v: d.severity })
	if (typeof d.verdict === 'string' && d.verdict) entries.push({ k: 'Verdict', v: d.verdict })
	if (typeof d.repo === 'string' && d.repo) entries.push({ k: 'Repo', v: d.repo })
	if (typeof d.branch === 'string' && d.branch) {
		entries.push({ k: 'Branch', v: `${d.branch}${d.target ? ` -> ${d.target}` : ''}` })
	}
	if (typeof d.headSha === 'string' && d.headSha) entries.push({ k: 'Verified HEAD', v: d.headSha.slice(0, 10) })
	if (typeof d.channel === 'string' && d.channel) entries.push({ k: 'Channel', v: `#${d.channel}` })
	if (typeof d.mode === 'string' && d.mode) entries.push({ k: 'Mode', v: d.mode })
	if (typeof d.worktree === 'string' && d.worktree) entries.push({ k: 'Worktree', v: d.worktree })
	if (typeof d.pane === 'string' && d.pane) {
		const info = panes[d.pane]
		entries.push({
			k: 'Herdr Pane',
			v: `${d.pane}${info?.live ? ` (${info.app ?? 'live'})` : ' (closed -> lead)'}`,
		})
	}

	if (!entries.length) return null

	return (
		<div className="props-grid">
			{entries.map((e) => (
				<div className="prop-item" key={e.k}>
					<span className="prop-k">{e.k}</span>
					{e.href ? (
						<a className="prop-v" href={e.href} target="_blank" rel="noreferrer" title={e.v}>
							{e.v}
						</a>
					) : (
						<span className="prop-v" title={e.v}>{e.v}</span>
					)}
				</div>
			))}
		</div>
	)
}

export function DetailPane({
	root,
	replies,
	panes,
	issueUrlTemplate,
	replyDraft,
	onReplyDraftChange,
	editingDraft,
	onEditingDraftChange,
	onEditDraft,
	onApprove,
	onCancel,
	onReopen,
	onWorkStatus,
	onReply,
	onReact,
	replyInputRef,
}: DetailPaneProps) {
	const [sending, setSending] = useState(false)
	const [savingDraft, setSavingDraft] = useState(false)
	const [draftBody, setDraftBody] = useState('')
	const scrollRef = useRef<HTMLDivElement>(null)
	const draftInputRef = useRef<HTMLTextAreaElement>(null)

	useEffect(() => {
		setDraftBody(root ? stripSchemaBlocks(root.text) : '')
		onEditingDraftChange(false)
	}, [root?.id, root?.revision, onEditingDraftChange])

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

	async function sendReply() {
		if (!root || !replyDraft.trim() || sending) return
		setSending(true)
		try {
			await onReply(root.id, replyDraft.trim())
			onReplyDraftChange('')
		} finally {
			setSending(false)
		}
	}

	return (
		<div className="detail-pane" aria-label="Item detail">
			<div className="detail-head">
				<span className="mono" style={{ fontSize: 12.5, color: 'var(--soft)' }}>
					#{root.channel}
				</span>
				<span style={{ color: 'var(--faint)' }}>/</span>
				<span className="pill">{badgeIdOf(root)}</span>
				{headerState && <span className={`pill ${stateTone(headerState)}`}>{headerState}</span>}
				{blockPane && (
					<span className={`pill ${paneInfo?.live ? 'good' : ''}`}>
						<span className={`live-dot ${paneInfo?.live ? '' : 'offline'}`} />
						{blockPane}
					</span>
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
				</div>
			</div>

			<div className="detail-scroll" ref={scrollRef}>
				<div className="detail-inner">
					<h1 className="detail-title">{titleOf(root)}</h1>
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
							<strong>Completed:</strong> {task.result}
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

					<MetadataStrip msg={root} panes={panes} issueUrlTemplate={issueUrlTemplate} />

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
						attachments={
							root.attachments?.length
								? root.attachments
								: [...replies].reverse().find((r) => r.attachments?.length)?.attachments ?? []
						}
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
								<AttachmentGallery attachments={r.attachments} />
							</div>
						))}

						<div className="composer">
							<Textarea
								ref={replyInputRef}
								aria-label="Reply to thread"
								placeholder="Reply to thread or ask the agent to revise this draft..."
								value={replyDraft}
								onValueChange={(v) => onReplyDraftChange(v)}
								autoResize
								submitShortcut="mod+enter"
								onSubmit={() => { void sendReply() }}
							/>
							<div className="composer-foot">
								<span>
									Replies route back to {paneInfo?.live ? `pane ${blockPane}` : 'your lead pane'}
								</span>
								<Button
									className="btn"
									disabled={!replyDraft.trim() || sending}
									onClick={() => sendReply()}
								>
									Send <kbd>⌘↵</kbd>
								</Button>
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	)
}
