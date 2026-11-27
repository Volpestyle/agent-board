import { useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { api } from '../api'
import { formatBytes } from '../format'
import type { BoardAttachment } from '../types'

const isImage = (a: BoardAttachment) =>
	a.type?.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(a.name)

const isVideo = (a: BoardAttachment) =>
	a.type?.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(a.name)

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

export function AttachmentGallery({ attachments }: { attachments: BoardAttachment[] }) {
	const [zoom, setZoom] = useState<BoardAttachment | null>(null)

	if (!attachments?.length) return null

	const media = attachments.filter((a) => isImage(a) || isVideo(a))
	const logs = attachments.filter((a) => !isImage(a) && !isVideo(a) && isTextLog(a))
	const other = attachments.filter((a) => !isImage(a) && !isVideo(a) && !isTextLog(a))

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
									<img src={url} alt={a.name} onClick={() => setZoom(a)} />
								) : (
									<video src={url} controls playsInline preload="metadata" />
								)}
								<div className="media-cap">
									<span title={a.name} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
										{a.name}
									</span>
									<a href={url} download={a.name} style={{ marginLeft: 8, flexShrink: 0 }}>
										{formatBytes(a.size) || 'save'}
									</a>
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

			<Dialog open={Boolean(zoom)} onOpenChange={(o) => { if (!o) setZoom(null) }}>
				<DialogBackdrop className="backdrop" />
				<DialogContent className="lightbox">
					<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
						<DialogTitle className="mono" style={{ margin: 0, fontSize: 13 }}>
							{zoom?.name}
						</DialogTitle>
						<DialogClose render={<Button className="icon-btn" />}>Close</DialogClose>
					</div>
					{zoom && <img src={api.attachmentUrl(zoom.id)} alt={zoom.name} />}
				</DialogContent>
			</Dialog>
		</div>
	)
}
