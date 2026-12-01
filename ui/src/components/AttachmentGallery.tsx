import { useEffect, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { api } from '../api'
import { formatBytes } from '../format'
import type { BoardAttachment } from '../types'

export const isImage = (a: BoardAttachment) =>
	a.type?.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(a.name)

export const isVideo = (a: BoardAttachment) =>
	a.type?.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(a.name)

export const isMediaAttachment = (a: BoardAttachment) => isImage(a) || isVideo(a)

const isTextLog = (a: BoardAttachment) =>
	a.type?.startsWith('text/') || a.type === 'application/json' || /\.(log|txt|md|json|diff|patch|csv)$/i.test(a.name)

function InlineLog({ att }: { att: BoardAttachment }) {
	const [open, setOpen] = useState(false)
	const [text, setText] = useState<string | null>(null)
	const [loading, setLoading] = useState(false)

	async function onOpenChange(next: boolean) {
		setOpen(next)
		if (next && text === null && !loading) {
			setLoading(true)
			try {
				const res = await fetch(api.attachmentUrl(att.id))
				setText(await res.text())
			} catch (e) {
				setText(`Failed to load log: ${(e as Error).message}`)
			} finally {
				setLoading(false)
			}
		}
	}

	return (
		<Collapsible className="log-card" open={open} onOpenChange={onOpenChange}>
			<CollapsibleTrigger className="log-trigger">
				<span>{open ? '▾' : '▸'}</span>
				<span>{att.name}</span>
				<span style={{ color: 'var(--faint)', marginLeft: 'auto' }}>{formatBytes(att.size)}</span>
				<a
					href={api.attachmentUrl(att.id)}
					download={att.name}
					onClick={(e) => e.stopPropagation()}
					style={{ marginLeft: 8, fontSize: 11.5 }}
				>
					download
				</a>
			</CollapsibleTrigger>
			<CollapsiblePanel>
				<pre className="log-body mono">{loading ? 'Loading...' : text ?? ''}</pre>
			</CollapsiblePanel>
		</Collapsible>
	)
}

export function MediaLightbox({
	items,
	activeId,
	onSelect,
	onClose,
}: {
	items: BoardAttachment[]
	activeId: string | null
	onSelect: (id: string) => void
	onClose: () => void
}) {
	const index = activeId ? items.findIndex((a) => a.id === activeId) : -1
	const active = index >= 0 ? items[index] : null
	const canCycle = items.length > 1

	useEffect(() => {
		if (!active || !canCycle) return
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey) return
			const target = e.target as HTMLElement | null
			if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
			const inVideo = target?.tagName === 'VIDEO'
			if ((!inVideo && e.key === 'ArrowLeft') || e.key === 'h' || e.key === 'k') {
				e.preventDefault()
				e.stopPropagation()
				const nextIdx = (index - 1 + items.length) % items.length
				onSelect(items[nextIdx].id)
			} else if ((!inVideo && e.key === 'ArrowRight') || e.key === 'l' || e.key === 'j') {
				e.preventDefault()
				e.stopPropagation()
				const nextIdx = (index + 1) % items.length
				onSelect(items[nextIdx].id)
			}
		}
		window.addEventListener('keydown', onKeyDown, true)
		return () => window.removeEventListener('keydown', onKeyDown, true)
	}, [active, canCycle, index, items, onSelect])

	const step = (delta: number) => {
		if (!canCycle || index < 0) return
		const nextIdx = (index + delta + items.length) % items.length
		onSelect(items[nextIdx].id)
	}

	const url = active ? api.attachmentUrl(active.id) : ''

	return (
		<Dialog open={Boolean(active)} onOpenChange={(o) => { if (!o) onClose() }}>
			<DialogBackdrop className="backdrop" />
			<DialogContent className="lightbox">
				<div className="lightbox-head">
					<DialogTitle className="mono lightbox-title" title={active?.name}>
						{active?.name}
					</DialogTitle>
					{canCycle && (
						<span className="mono lightbox-count">
							{index + 1} / {items.length}
						</span>
					)}
					<div className="lightbox-actions">
						{canCycle && (
							<>
								<Button className="icon-btn" aria-label="Previous media" title="Previous (← / h)" onClick={() => step(-1)}>
									←
								</Button>
								<Button className="icon-btn" aria-label="Next media" title="Next (→ / l)" onClick={() => step(1)}>
									→
								</Button>
							</>
						)}
						{active && (
							<a className="icon-btn" href={url} download={active.name} style={{ textDecoration: 'none' }}>
								{formatBytes(active.size) || 'Save'}
							</a>
						)}
						<DialogClose render={<Button className="icon-btn" />}>Close</DialogClose>
					</div>
				</div>

				{active && (
					<div className="lightbox-stage">
						{canCycle && (
							<button
								type="button"
								className="lightbox-nav prev"
								aria-label="Previous media"
								title="Previous (← / h)"
								onClick={() => step(-1)}
							>
								‹
							</button>
						)}
						{isVideo(active) ? (
							<video key={active.id} src={url} controls autoPlay playsInline />
						) : (
							<img key={active.id} src={url} alt={active.name} />
						)}
						{canCycle && (
							<button
								type="button"
								className="lightbox-nav next"
								aria-label="Next media"
								title="Next (→ / l)"
								onClick={() => step(1)}
							>
								›
							</button>
						)}
					</div>
				)}

				{canCycle && (
					<div className="lightbox-strip" role="listbox" aria-label="Issue media">
						{items.map((item, i) => {
							const itemUrl = api.attachmentUrl(item.id)
							const selected = item.id === active?.id
							return (
								<button
									key={item.id}
									type="button"
									className={`lightbox-thumb${selected ? ' active' : ''}`}
									aria-selected={selected}
									title={`${i + 1}. ${item.name}`}
									onClick={() => onSelect(item.id)}
								>
									{isVideo(item) ? (
										<span className="lightbox-thumb-vid">▶</span>
									) : (
										<img src={itemUrl} alt={item.name} />
									)}
								</button>
							)
						})}
					</div>
				)}
			</DialogContent>
		</Dialog>
	)
}

export function AttachmentGallery({
	attachments,
	onOpenMedia,
}: {
	attachments: BoardAttachment[]
	onOpenMedia?: (att: BoardAttachment) => void
}) {
	const [localZoomId, setLocalZoomId] = useState<string | null>(null)

	if (!attachments?.length) return null

	const media = attachments.filter(isMediaAttachment)
	const logs = attachments.filter((a) => !isMediaAttachment(a) && isTextLog(a))
	const other = attachments.filter((a) => !isMediaAttachment(a) && !isTextLog(a))
	const openMedia = onOpenMedia ?? ((att: BoardAttachment) => setLocalZoomId(att.id))

	return (
		<div className="att-section">
			<div className="att-label">Attachments ({attachments.length})</div>

			{media.length > 0 && (
				<div className="media-grid">
					{media.map((a) => {
						const url = api.attachmentUrl(a.id)
						return (
							<div className="media-card" key={a.id}>
								{isImage(a) ? (
									<img src={url} alt={a.name} onClick={() => openMedia(a)} />
								) : (
									<video src={url} controls playsInline preload="metadata" />
								)}
								<div className="media-cap">
									<span title={a.name} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
										{a.name}
									</span>
									<div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 8, flexShrink: 0 }}>
										{isVideo(a) && (
											<button
												type="button"
												className="media-expand-btn"
												title={`Enlarge ${a.name}`}
												aria-label={`Enlarge ${a.name}`}
												onClick={() => openMedia(a)}
											>
												⤢
											</button>
										)}
										<a href={url} download={a.name}>
											{formatBytes(a.size) || 'save'}
										</a>
									</div>
								</div>
							</div>
						)
					})}
				</div>
			)}

			{logs.map((a) => (
				<InlineLog key={a.id} att={a} />
			))}

			{other.length > 0 && (
				<div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
					{other.map((a) => (
						<a key={a.id} className="pill" href={api.attachmentUrl(a.id)} download={a.name}>
							{a.name} {formatBytes(a.size)}
						</a>
					))}
				</div>
			)}

			{!onOpenMedia && (
				<MediaLightbox
					items={media}
					activeId={localZoomId}
					onSelect={setLocalZoomId}
					onClose={() => setLocalZoomId(null)}
				/>
			)}
		</div>
	)
}
