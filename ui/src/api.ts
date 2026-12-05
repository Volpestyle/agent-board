import type { BoardAttachment, BoardEvent, BoardMessage, PaneInfo, SnapshotResponse, ThreadResponse } from './types'

async function req<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(path, {
		...init,
		headers: {
			'content-type': 'application/json',
			...(init?.headers ?? {}),
		},
	})
	const data = await res.json().catch(() => ({}))
	if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
	return data as T
}

export const api = {
	snapshot: () => req<SnapshotResponse>('/ui-api/snapshot'),
	thread: (id: string) => req<ThreadResponse>(`/ui-api/thread/${encodeURIComponent(id)}`),
	unblock: (id: string) => req<{ message: BoardMessage }>(`/ui-api/tasks/${encodeURIComponent(id)}/unblock`, { method: 'POST', body: '{}' }),
	cancel: (id: string, reason?: string) => req<{ message: BoardMessage }>(`/ui-api/tasks/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
	reopen: (id: string) => req<{ message: BoardMessage }>(`/ui-api/tasks/${encodeURIComponent(id)}/reopen`, { method: 'POST', body: '{}' }),
	reply: (id: string, text: string, attachments?: string[]) =>
		req<{ message: BoardMessage }>(`/ui-api/threads/${encodeURIComponent(id)}/reply`, {
			method: 'POST',
			body: JSON.stringify(attachments?.length ? { text, attachments } : { text }),
		}),
	upload: async (file: File): Promise<{ attachment: BoardAttachment }> => {
		const res = await fetch('/ui-api/attachments', {
			method: 'POST',
			headers: {
				'content-type': file.type || 'application/octet-stream',
				'x-file-name': encodeURIComponent(file.name || 'pasted-file'),
			},
			body: file,
		})
		const data = await res.json().catch(() => ({}))
		if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
		return data as { attachment: BoardAttachment }
	},
	edit: (id: string, text: string) => req<{ message: BoardMessage }>(`/ui-api/messages/${encodeURIComponent(id)}/edit`, { method: 'POST', body: JSON.stringify({ text }) }),
	delete: (id: string) => req<{ ok: true }>(`/ui-api/messages/${encodeURIComponent(id)}/delete`, { method: 'POST', body: '{}' }),
	clearQueued: (ids: string[]) => req<{ cleared: string[]; failed: Array<{ id: string; error: string }> }>('/ui-api/tasks/clear', { method: 'POST', body: JSON.stringify({ ids }) }),
	setWorkStatus: (id: string, status: string) => req<{ message: BoardMessage }>(`/ui-api/work/${encodeURIComponent(id)}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
	react: (id: string, emoji: string, remove = false) => req<{ ok: true }>(`/ui-api/threads/${encodeURIComponent(id)}/react`, { method: 'POST', body: JSON.stringify({ emoji, remove }) }),
	post: (channel: string, text: string) => req<{ message: BoardMessage }>(`/ui-api/channels/${encodeURIComponent(channel)}/post`, { method: 'POST', body: JSON.stringify({ text }) }),
	focusPane: (id: string) => req<{ ok: true }>(`/ui-api/panes/${encodeURIComponent(id)}/focus`, { method: 'POST', body: '{}' }),
	attachmentUrl: (id: string) => `/ui-api/attachments/${encodeURIComponent(id)}`,
}

export function subscribeEvents(
	after: string | null,
	onEvent: (ev: BoardEvent) => void,
	onState: (state: string) => void,
	onPanes?: (data: { panes: Record<string, PaneInfo>; leadPane?: string | null }) => void,
): () => void {
	const qs = after ? `?after=${encodeURIComponent(after)}` : ''
	const es = new EventSource(`/ui-api/stream${qs}`)
	es.addEventListener('state', (e) => {
		try { onState(JSON.parse((e as MessageEvent).data).state) } catch {}
	})
	es.addEventListener('board', (e) => {
		try { onEvent(JSON.parse((e as MessageEvent).data)) } catch {}
	})
	es.addEventListener('panes', (e) => {
		try { onPanes?.(JSON.parse((e as MessageEvent).data)) } catch {}
	})
	es.onerror = () => onState('retrying')
	return () => es.close()
}
