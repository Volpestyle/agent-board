export interface BoardActor {
	kind: 'person' | 'agent' | 'system' | string
	handle: string
	name: string
	avatar?: string | null
	via?: { name: string; environment?: string | null } | null
}

export interface BoardAttachment {
	id: string
	name: string
	type?: string
	size?: number
}

export interface BoardBlock {
	schema: string
	version: number
	data: Record<string, unknown>
}

export interface BoardTask {
	state: 'waiting' | 'ready' | 'claimed' | 'blocked' | 'completed' | 'failed' | 'canceled'
	owner: string
	by: string
	for?: string | null
	epoch: number
	blocked?: { reason?: string; kind?: string; at?: string } | null
	result?: string | null
	reason?: string | null
	needs?: string[]
	claim?: { by: string; until: string } | null
}

export interface BoardMessage {
	id: string
	channel: string
	text: string
	re: string | null
	labels: Record<string, string>
	reactions: Record<string, string[]>
	by: { actor: string; principal: string; profile: string | null }
	createdAt: string
	editedAt?: string | null
	deleted?: boolean
	attachments: BoardAttachment[]
	blocks: BoardBlock[]
	task?: BoardTask | null
	version: number
	revision: number
	author?: BoardActor
}

export interface ThreadSummary {
	message: BoardMessage
	replyCount?: number
	replies?: number
	latestReply?: BoardMessage | null
}

export interface PaneInfo {
	live: boolean
	app: string | null
	state: string | null
	where: string | null
	title: string | null
}

export interface SnapshotResponse {
	me: { actor?: string; handle?: string; name?: string }
	channels: string[]
	tasks: Array<ThreadSummary | BoardMessage>
	activity: ThreadSummary[]
	byChannel: Record<string, ThreadSummary[]>
	cursor: string | null
	panes: Record<string, PaneInfo>
	leadPane?: string | null
	repoUrls?: Record<string, string>
	config?: { issueUrlTemplate?: string }
}

export interface ThreadResponse {
	message: BoardMessage
	replies: BoardMessage[]
	cursor: string
	panes: Record<string, PaneInfo>
	leadPane?: string | null
	repoUrls?: Record<string, string>
}

export interface BoardEvent {
	cursor: string
	type: string
	createdAt: string
	payload: Record<string, unknown>
	message?: BoardMessage | null
	actor?: BoardActor
}
