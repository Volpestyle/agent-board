import React from 'react'
import { T, TYPED } from './timeline.mjs'

export const APP_W = 1519
export const APP_H = 920

const clamp = (v: number) => Math.max(0, Math.min(1, v))
const outCubic = (p: number) => 1 - Math.pow(1 - p, 3)
export const prog = (t: number, start: number, dur: number) => outCubic(clamp((t - start) / dur))
const pop = (t: number, at: number) => {
	const p = clamp((t - at) / 0.32)
	return t < at ? 1 : 1 + 0.38 * Math.sin(p * Math.PI) * (1 - p)
}

type RowKey = 'alert' | 'mr' | 'lin' | 'w1' | 'w2' | 'w3'

const linState = (t: number) =>
	t < T.ready ? 'blocked' : t < T.claimed ? 'ready' : t < T.completed ? 'claimed' : 'completed'
const tone: Record<string, string> = { blocked: 'fix', ready: 'question', claimed: 'decision', completed: 'good' }

function rows(t: number): Record<RowKey, { id: string; title: string; ch: string; by: string; files?: number; dot: string; born: number }> {
	return {
		alert: { id: 'DD-327448', title: 'Monitor 327448 entered warn (verdict: tune)', ch: 'alerts', by: 'watchdog', dot: 'warn', born: T.arrAlert },
		mr: { id: '#128', title: 'Open PR: fix(#128): retry backoff', ch: 'outbox/pr', by: 'claude', dot: 'blocked', born: T.arrMr },
		lin: { id: '#128', title: 'Issue comment: #128', ch: 'outbox/issues', by: 'claude', files: 3, dot: linState(t), born: T.arrLin },
		w1: { id: '#128', title: '#128: Implementing webhook retry backoff', ch: 'work', by: 'claude', dot: 'ready', born: -720 },
		w2: { id: '#131', title: '#131: Streaming CSV export for reports', ch: 'work', by: 'codex', dot: 'ready', born: -2040 },
		w3: { id: '#119', title: '#119: Flaky checkout test under parallel CI', ch: 'work', by: 'agy', dot: 'blocked', born: -4300 },
	}
}

const EVENTS = [T.uiIn, T.arrLin, T.arrMr, T.arrAlert, T.clickRow, T.ready, T.claimed, T.completed, T.composed, T.presented]
function age(t: number, born: number) {
	const now = Math.max(...EVENTS.filter((e) => e <= t), T.uiIn)
	const s = Math.max(0, Math.floor(now - born))
	if (s < 60) return `${s}s`
	const m = Math.floor(s / 60)
	return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h`
}

function Mark({ size = 20 }: { size?: number }) {
	return (
		<svg viewBox="0 0 24 24" width={size} height={size} fill="none">
			<rect x="2.5" y="2.5" width="19" height="19" rx="5" stroke="currentColor" strokeWidth="1.6" opacity="0.9" />
			<rect x="6" y="6.5" width="4.5" height="11" rx="1.5" fill="currentColor" opacity="0.88" />
			<rect x="13" y="6.5" width="5" height="5" rx="1.5" className="brand-accent" />
			<rect x="13" y="13.5" width="5" height="4" rx="1.5" fill="currentColor" opacity="0.38" />
		</svg>
	)
}

function RailItem({ label, count, hot, selected, popAt, t }: { label: string; count?: number; hot?: boolean; selected?: boolean; popAt?: number[]; t: number }) {
	const scale = Math.max(1, ...(popAt ?? []).map((at) => pop(t, at)))
	return (
		<div className="rail-item" {...(selected ? { 'data-selected': '' } : {})}>
			<span>{label}</span>
			{count ? (
				<span className={`rail-count${hot ? ' hot' : ''}`} style={{ transform: `scale(${scale})`, display: 'inline-block' }}>
					{count}
				</span>
			) : null}
		</div>
	)
}

function Rail({ t }: { t: number }) {
	const lin = t >= T.arrLin ? 1 : 0
	const mr = t >= T.arrMr ? 1 : 0
	const alert = t >= T.arrAlert ? 1 : 0
	const approved = t >= T.ready ? 1 : 0
	const cp = prog(t, T.composed, 0.4)
	return (
		<aside className="rail" style={{ flex: '0 0 224px' }}>
			<div className="rail-head">
				<span className="brand-mark live">
					<Mark />
				</span>
				<span className="icon-btn icon-only" style={{ marginLeft: 'auto' }}>
					<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
						<circle cx="11" cy="11" r="7" />
						<path d="m20 20-3.5-3.5" />
					</svg>
				</span>
			</div>
			<div className="rail-nav" style={{ overflow: 'hidden' }}>
				<div className="rail-group-label">Views</div>
				<RailItem t={t} label="Inbox" count={lin + mr - approved} hot popAt={[T.arrLin, T.arrMr, T.ready]} />
				<RailItem t={t} label="My Work" count={3} />
				<RailItem t={t} label="All tasks" count={lin + mr} popAt={[T.arrLin, T.arrMr]} />
				<RailItem t={t} label="Activity" selected={t < T.composed} />
				{cp > 0 && (
					<div style={{ height: 65 * cp, opacity: cp, overflow: 'hidden' }}>
						<div className="rail-group-label">Composed</div>
						<div style={{ transform: `translateX(${(1 - cp) * -14}px)` }}>
							<RailItem t={t} label="Issue 128" selected />
						</div>
					</div>
				)}
				<div className="rail-group-label">Channels</div>
				<RailItem t={t} label="#work" count={3} />
				<RailItem t={t} label="#alerts" count={alert} popAt={[T.arrAlert]} />
				<RailItem t={t} label="#outbox/issues" count={lin - approved} hot popAt={[T.arrLin]} />
				<RailItem t={t} label="#outbox/pr" count={mr} hot popAt={[T.arrMr]} />
				<RailItem t={t} label="#outbox/chat" />
			</div>
			<div className="rail-foot">
				<span className="icon-btn">⌘K</span>
				<span className="icon-btn">Light</span>
				<span className="icon-btn" style={{ marginLeft: 'auto' }}>
					vb
				</span>
			</div>
		</aside>
	)
}

function Row({ k, t, reveal = 1, shift = 0 }: { k: RowKey; t: number; reveal?: number; shift?: number }) {
	const r = rows(t)[k]
	const selected = (t >= T.presented ? 'mr' : t >= T.clickRow ? 'lin' : 'w1') === k
	const hover = k === 'lin' && t >= T.clickRow - 0.45 && t < T.clickRow
	const dotClass = r.dot
	const dotPop = k === 'lin' ? Math.max(pop(t, T.ready), pop(t, T.claimed), pop(t, T.completed)) : 1
	return (
		<div style={{ height: 60 * reveal, overflow: 'hidden', opacity: reveal }}>
			<div
				className="issue-row"
				data-a={`row-${k}`}
				style={{ height: 60, transform: `translateY(${shift}px)` }}
				{...(selected ? { 'data-selected': '' } : {})}
				{...(hover ? { 'data-highlighted': '' } : {})}
			>
				<span className={`dot ${dotClass}`} style={{ transform: `scale(${dotPop})` }} />
				<span className="row-id">{r.id}</span>
				<div className="row-main">
					<div className="row-title">{r.title}</div>
					<div className="row-meta">
						<span>#{r.ch}</span>
						<span>·</span>
						<span>{r.by}</span>
						{r.files ? (
							<>
								<span>·</span>
								<span>{r.files} files</span>
							</>
						) : null}
						<span style={{ marginLeft: 'auto' }}>{age(t, r.born)}</span>
					</div>
				</div>
			</div>
		</div>
	)
}

function GroupHdr({ label, n }: { label: string; n: number }) {
	return (
		<div className="group-hdr" style={{ position: 'static' }}>
			<span>{label}</span>
			<span>{n}</span>
		</div>
	)
}

function List({ t }: { t: number }) {
	const composed = t >= T.composed
	const n = 3 + (t >= T.arrLin ? 1 : 0) + (t >= T.arrMr ? 1 : 0) + (t >= T.arrAlert ? 1 : 0)
	const stag = (i: number) => prog(t, T.composed + 0.05 + i * 0.07, 0.3)
	return (
		<div className="list-pane" style={{ flex: '0 0 490px', width: 490 }}>
			<div className="list-head">
				<div className="list-title-row">
					<span className="list-title">{composed ? 'Issue 128' : 'Activity'}</span>
					<span className="list-sub">{composed ? 4 : n}</span>
					<span className="icon-btn icon-only" style={{ marginLeft: 'auto' }}>
						<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
							<path d="M21 12a9 9 0 1 1-2.64-6.36" />
							<path d="M21 3v6h-6" />
						</svg>
					</span>
				</div>
				<div className="search-wrap">
					<div className="search-input" style={{ color: 'var(--faint)' }}>
						Filter by ticket, channel, text...
					</div>
					<kbd className="search-kbd">/</kbd>
				</div>
			</div>
			<div className="issue-list" style={{ overflow: 'hidden' }}>
				{composed ? (
					<>
						{(
							[
								['Awaiting approval', ['mr']],
								['Completed / Canceled', ['lin']],
								['Threads', ['alert', 'w1']],
							] as Array<[string, RowKey[]]>
						).map(([label, keys], gi) => (
							<div key={label} style={{ opacity: stag(gi * 1.4), transform: `translateY(${(1 - stag(gi * 1.4)) * 10}px)` }}>
								<GroupHdr label={label} n={keys.length} />
								{keys.map((k) => (
									<Row key={k} k={k} t={t} />
								))}
							</div>
						))}
					</>
				) : (
					<>
						<GroupHdr label="Latest activity" n={n} />
						{(
							[
								['alert', T.arrAlert],
								['mr', T.arrMr],
								['lin', T.arrLin],
							] as Array<[RowKey, number]>
						).map(([k, at]) => {
							const p = prog(t, at, 0.5)
							return p > 0 ? <Row key={k} k={k} t={t} reveal={p} shift={(1 - p) * -10} /> : null
						})}
						<Row k="w1" t={t} />
						<Row k="w2" t={t} />
						<Row k="w3" t={t} />
					</>
				)}
			</div>
		</div>
	)
}

function Thumb({ video }: { video?: boolean }) {
	const bars = [22, 34, 30, 52, 78, 64, 40, 28, 24, 20, 26, 22]
	return (
		<div style={{ height: 184, background: '#0d0d10', position: 'relative', overflow: 'hidden' }}>
			<div style={{ position: 'absolute', inset: '14px 16px auto', display: 'flex', alignItems: 'center', gap: 8, font: '500 10.5px "Geist Mono", monospace', color: 'var(--faint)' }}>
				<span style={{ color: 'var(--soft)' }}>{video ? 'npm run verify' : 'Webhook deliveries'}</span>
				<span style={{ marginLeft: 'auto' }}>{video ? '00:14' : 'last 15m'}</span>
			</div>
			{video ? (
				<>
					<div style={{ position: 'absolute', inset: '44px 16px auto', display: 'flex', flexDirection: 'column', gap: 7 }}>
						{[72, 58, 64, 46].map((w, i) => (
							<div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
								<span style={{ width: 6, height: 6, borderRadius: 3, background: 'var(--good)' }} />
								<span style={{ height: 6, width: `${w}%`, borderRadius: 3, background: 'var(--line)' }} />
							</div>
						))}
					</div>
					<div style={{ position: 'absolute', left: '50%', top: '50%', width: 44, height: 44, margin: '-22px 0 0 -22px', borderRadius: 22, background: 'rgba(237,237,240,0.92)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
						<svg width="16" height="16" viewBox="0 0 16 16">
							<path d="M4.5 2.5v11l9-5.5z" fill="#0b0b0d" />
						</svg>
					</div>
					<div style={{ position: 'absolute', left: 16, right: 16, bottom: 14, height: 3, borderRadius: 2, background: 'var(--line)' }}>
						<div style={{ width: '18%', height: '100%', borderRadius: 2, background: 'var(--text)' }} />
					</div>
				</>
			) : (
				<>
					<div style={{ position: 'absolute', left: 16, right: 16, bottom: 34, height: 96, display: 'flex', alignItems: 'flex-end', gap: 9, borderBottom: '1px solid var(--line)' }}>
						{bars.map((h, i) => (
							<div key={i} style={{ flex: 1, height: `${h}%`, borderRadius: '3px 3px 0 0', background: i >= 3 && i <= 6 ? 'var(--fix)' : 'var(--good)', opacity: i >= 3 && i <= 6 ? 0.9 : 0.55 }} />
						))}
					</div>
					<div style={{ position: 'absolute', left: 16, bottom: 12, font: '400 10px "Geist Mono", monospace', color: 'var(--faint)' }}>retries back off: 1s, 2s, 4s</div>
				</>
			)}
		</div>
	)
}

const LOG = ['$ npm run verify -- --suite webhooks', '✓ retries on 5xx with backoff 1s, 2s, 4s', '✓ gives up after 5 attempts', '✓ replayed deliveries keep their signature', '✓ 12 of 12 checks passed in 8.4s']

function Attachments({ t }: { t: number }) {
	const lp = prog(t, T.clickLog, 0.35)
	const hot = t >= T.clickLog - 0.4 && t < T.clickLog + 0.6
	return (
		<div className="att-section">
			<div className="att-label">Attachments (3)</div>
			<div className="media-grid">
				<div className="media-card">
					<Thumb />
					<div className="media-cap">
						<span>retry-timeline.png</span>
						<a>184.2 KB</a>
					</div>
				</div>
				<div className="media-card">
					<Thumb video />
					<div className="media-cap">
						<span>verify-run.mp4</span>
						<a>2.4 MB</a>
					</div>
				</div>
			</div>
			<div className="log-card">
				<div className="log-trigger" data-a="log" style={{ color: hot ? 'var(--text)' : undefined }}>
					<span>{lp > 0 ? '▾' : '▸'}</span>
					<span>verify.log</span>
					<span style={{ color: 'var(--faint)', marginLeft: 'auto' }}>3.1 KB</span>
					<a style={{ marginLeft: 8, fontSize: 11.5 }}>download</a>
				</div>
				{lp > 0 && (
					<div style={{ height: 111 * lp, overflow: 'hidden' }}>
						<pre className="log-body mono" style={{ overflow: 'hidden' }}>
							{LOG.map((l, i) => (
								<div key={i} style={{ opacity: prog(t, T.clickLog + 0.12 + i * 0.07, 0.2), color: l.startsWith('✓') ? undefined : 'var(--soft)' }}>
									{l.startsWith('✓') ? (
										<>
											<span style={{ color: 'var(--good)' }}>✓</span>
											{l.slice(1)}
										</>
									) : (
										l
									)}
								</div>
							))}
						</pre>
					</div>
				)}
			</div>
		</div>
	)
}

const SEL = 'rgba(64, 124, 220, 0.62)'

function LinBody({ t }: { t: number }) {
	const editing = t >= T.clickEdit && t < T.clickApprove
	const typed = t < T.typeStart ? null : TYPED.slice(0, Math.min(TYPED.length, Math.floor(((t - T.typeStart) / (T.typeEnd - T.typeStart)) * TYPED.length) + 1))
	const word = typed ?? 'locally'
	const selected = t >= T.selectWord && t < T.typeStart
	const dirty = typed !== null
	const caretOn = Math.floor((t - T.selectWord) * 2) % 2 === 0 || (t >= T.typeStart && t < T.typeEnd + 0.3)
	const sp = prog(t, T.ready, 0.4)
	const flat = 1 - sp
	const line = `rgba(31,31,35,${flat})`
	return (
		<div
			className={`draft-surface${editing ? ' editing' : ''}`}
			style={sp > 0 ? { borderColor: line, background: `rgba(16,16,18,${flat})` } : undefined}
		>
			<div style={{ height: sp > 0 ? 41 * flat : undefined, opacity: flat, overflow: 'hidden' }}>
				<div className="draft-bar">
					<span className="draft-tag">Draft copy</span>
					{dirty && <span className="draft-dirty">unsaved edits</span>}
					<div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
						{editing ? (
							<>
								<span className="icon-btn">Discard</span>
								<span className="btn" style={{ opacity: dirty ? 1 : 0.5 }}>
									Save draft
								</span>
							</>
						) : (
							<span className="icon-btn">
								Edit inline <kbd>e</kbd>
							</span>
						)}
					</div>
				</div>
			</div>
			{editing ? (
				<div className="draft-editor">
					<div style={{ font: '400 14px/1.6 "DM Sans", sans-serif', whiteSpace: 'pre-wrap', minHeight: 120 }}>
						{'## Issue comment: `#128`\n\nVerified '}
						<span data-a="word" style={{ background: selected ? SEL : undefined, borderRadius: 2 }}>
							{word}
						</span>
						<span style={{ display: 'inline-block', width: 0, position: 'relative' }}>
							{!selected && caretOn && t >= T.selectWord && <span style={{ position: 'absolute', left: -1, top: -15, width: 1, height: 19, background: 'var(--text)' }} />}
						</span>
						{': webhook retries now back off (1s, 2s, 4s).\n\n- 12 of 12 checks pass in `verify.log`\n- Screenshot and recording attached'}
					</div>
					<div className="draft-hint">
						<span>Press ⌘↵ to save draft, Esc to cancel editing, or Save & Approve to publish immediately.</span>
					</div>
				</div>
			) : (
				<div className="md draft-preview" style={sp > 0 ? { padding: `${14 * flat}px ${16 * flat}px` } : undefined}>
					<h2 style={{ marginTop: 16 * (sp > 0 ? flat : 1) }}>
						Issue comment: <code>#128</code>
					</h2>
					<p>Verified {dirty ? TYPED : 'locally'}: webhook retries now back off (1s, 2s, 4s).</p>
					<ul>
						<li>
							12 of 12 checks pass in <code>verify.log</code>
						</li>
						<li>Screenshot and recording attached</li>
					</ul>
				</div>
			)}
		</div>
	)
}

const MR_RAW = '## Open PR: `fix(#128): retry backoff`\n\n- **Branch:** `fix/128-backoff` -> `main`\n- **Verified HEAD:** `4f2a91c7d0`\n\nRetries failed webhook deliveries with exponential backoff and gives up after 5 attempts.'

function MrBody({ t }: { t: number }) {
	const caretOn = Math.floor((t - T.presented) * 2) % 2 === 0
	return (
		<div className="draft-surface editing">
			<div className="draft-bar">
				<span className="draft-tag">Draft copy</span>
				<div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
					<span className="icon-btn">Discard</span>
					<span className="btn" style={{ opacity: 0.5 }}>
						Save draft
					</span>
				</div>
			</div>
			<div className="draft-editor">
				<div style={{ font: '400 14px/1.6 "DM Sans", sans-serif', whiteSpace: 'pre-wrap', minHeight: 120 }}>
					{MR_RAW}
					<span style={{ display: 'inline-block', width: 0, position: 'relative' }}>
						{caretOn && <span style={{ position: 'absolute', left: 1, top: -15, width: 1, height: 19, background: 'var(--text)' }} />}
					</span>
				</div>
				<div className="draft-hint">
					<span>Press ⌘↵ to save draft, Esc to cancel editing, or Save & Approve to publish immediately.</span>
				</div>
			</div>
		</div>
	)
}

function Props({ items }: { items: Array<[string, string]> }) {
	return (
		<div className="props-grid">
			{items.map(([k, v]) => (
				<div className="prop-item" key={k}>
					<span className="prop-k">{k}</span>
					<span className="prop-v">{v}</span>
				</div>
			))}
		</div>
	)
}

function Detail({ t }: { t: number }) {
	const mr = t >= T.presented
	const state = mr ? 'blocked' : linState(t)
	const editing = mr || (t >= T.clickEdit && t < T.clickApprove)
	const dirty = !mr && t >= T.typeStart
	const actions = mr ? 1 : 1 - prog(t, T.clickApprove + 0.05, 0.2)
	const hold = mr ? 1 : 1 - prog(t, T.ready, 0.35)
	const done = mr ? 0 : prog(t, T.completed, 0.45)
	const scroll = mr ? 142 * prog2(t, [T.whip3[1] + 0.15, T.whip3[1] + 0.75]) : 396 * (prog2(t, T.scrollDown) - prog2(t, T.scrollUp)) + 96 * (prog(t, T.clickLog + 0.05, 0.5) - prog2(t, T.scrollUp))
	const hot = (name: string) =>
		(name === 'edit' && t >= T.clickEdit - 0.35 && t < T.clickEdit + 0.25) || (name === 'approve' && (mr ? t >= T.uiOut - 0.5 : t >= T.clickApprove - 0.4))
	const press = (at: number) => (t >= at - 0.02 && t < at + 0.1 ? 0.96 : 1)
	const selN = Math.round(clamp((t - T.selStart) / (T.selEnd - T.selStart)) * RESULT_URL.length)
	const pulse = clamp((t - T.agentNotice) / 0.9)
	return (
		<div className="detail-pane" style={{ flex: 1, minWidth: 0 }}>
			<div className="detail-head" style={{ flexWrap: 'nowrap', height: 53 }}>
				<span className="mono" style={{ fontSize: 12.5, color: 'var(--soft)' }}>
					#{mr ? 'outbox/pr' : 'outbox/issues'}
				</span>
				<span style={{ color: 'var(--faint)' }}>/</span>
				<span className="pill">#128</span>
				<span
					className={`pill ${tone[state]}`}
					data-a="state"
					style={{ transform: `scale(${mr ? 1 : Math.max(pop(t, T.ready), pop(t, T.claimed), pop(t, T.completed)) * 0.5 + 0.5})` }}
				>
					{state}
				</span>
				<span className="pill good" style={{ position: 'relative' }}>
					<span className="live-dot" style={{ position: 'relative' }}>
						{!mr && pulse > 0 && pulse < 1 && (
							<span style={{ position: 'absolute', inset: -pulse * 9, borderRadius: 99, border: '1.5px solid var(--good)', opacity: 1 - pulse }} />
						)}
					</span>
					t4k2
				</span>
				{actions > 0 && (
					<div className="detail-actions" style={{ opacity: actions }}>
						<span className="btn">👍</span>
						<span
							className="btn"
							data-a="edit"
							style={{ transform: `scale(${press(T.clickEdit)})`, ...(hot('edit') ? { borderColor: 'var(--faint)', background: 'var(--pane-hover)' } : {}) }}
						>
							{editing ? 'Preview' : 'Edit'} <kbd>e</kbd>
						</span>
						<span className="btn danger">
							Cancel <kbd>x</kbd>
						</span>
						<span style={{ position: 'relative', display: 'inline-flex' }}>
							<span
								className="btn approve"
								data-a="approve"
								style={{
									transform: `scale(${press(T.clickApprove)})`,
									...(hot('approve') ? { borderColor: 'var(--good)', background: 'color-mix(in srgb, var(--good) 24%, var(--bg))' } : {}),
								}}
							>
								{dirty ? 'Save & Approve' : 'Approve'} <kbd>a</kbd>
							</span>
						</span>
					</div>
				)}
			</div>
			<div className="detail-scroll" style={{ overflow: 'hidden' }}>
				<div className="detail-inner" style={{ transform: `translateY(${-scroll}px)` }}>
					<h1 className="detail-title">{mr ? 'Open PR: fix(#128): retry backoff' : 'Issue comment: #128'}</h1>
					<div className="detail-byline">
						<span>claude via dev</span>
						<span>·</span>
						<span>{age(t, mr ? T.arrMr : T.arrLin)} ago</span>
						{!mr && t >= T.ready && (
							<>
								<span>·</span>
								<span style={{ color: 'var(--soft)' }}>edited</span>
							</>
						)}
						<span>·</span>
						<span className="mono">id #{mr ? 42 : 41}</span>
					</div>
					{hold > 0 && (
						<div style={{ height: 58 * hold, opacity: hold, overflow: 'hidden' }}>
							<div className="hold-banner">
								<span className="dot blocked" />
								<span>
									<strong>Draft awaiting confirmation:</strong>{' '}
									{mr ? 'Approve push 4f2a91c7 and PR for fix/128-backoff' : 'Approve issue comment on #128'}
								</span>
							</div>
						</div>
					)}
					{done > 0 && (
						<div style={{ height: 58 * done, opacity: done, overflow: 'hidden' }}>
							<div className="done-banner" style={{ transform: `translateY(${(1 - done) * -8}px)` }}>
								<strong>Completed:</strong>{' '}
								<span data-a="sel0" />
								<span style={{ background: selN > 0 ? SEL : undefined, borderRadius: 2 }}>{RESULT_URL.slice(0, selN)}</span>
								<span data-a="sel1" />
								{RESULT_URL.slice(selN)}
								<span data-a="selEnd" />
							</div>
						</div>
					)}
					{mr ? (
						<Props
							items={[
								['Ticket', '#128'],
								['Repo', 'webhooks-api'],
								['Branch', 'fix/128-backoff -> main'],
								['Verified HEAD', '4f2a91c7d0'],
								['Worktree', '~/code/webhooks-api'],
								['Herdr Pane', 't4k2 (claude-code)'],
							]}
						/>
					) : (
						<Props
							items={[
								['Ticket', '#128'],
								['Action', 'comment'],
								['Herdr Pane', 't4k2 (claude-code)'],
							]}
						/>
					)}
					{mr ? <MrBody t={t} /> : <LinBody t={t} />}
					{!mr && <Attachments t={t} />}
					<div className="replies">
						<div className="att-label">Thread (0)</div>
						<div className="composer">
							<div style={{ color: 'var(--faint)', fontSize: 13.5, minHeight: 52 }}>Reply to thread or ask the agent to revise this draft...</div>
							<div className="composer-foot">
								<span>Replies route back to pane t4k2</span>
								<span className="btn" style={{ opacity: 0.5 }}>
									Send <kbd>⌘↵</kbd>
								</span>
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	)
}

const RESULT_URL = 'https://github.com/acme/webhooks-api/issues/128#comment-41'
const inOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2)
const prog2 = (t: number, [a, b]: number[]) => inOut(clamp((t - a) / (b - a)))

export function Board({ t }: { t: number }) {
	return (
		<div className="app-shell" style={{ width: APP_W, height: APP_H, borderRadius: 12, overflow: 'hidden', outline: '1px solid var(--line)', background: 'var(--bg)' }}>
			<div className="workbench">
				<Rail t={t} />
				<div className="main-split">
					<List t={t} />
					<div className="split-handle" />
					<Detail t={t} />
				</div>
			</div>
			<footer className="keys">
				{[
					['h/l', 'pane'],
					['j/k', 'move'],
					['/', 'search'],
					['e', 'edit draft'],
					['a', 'approve'],
					['x', 'cancel'],
					['r', 'reply'],
					['⌘K', 'command'],
					['t', 'theme'],
				].map(([k, l]) => (
					<span key={l}>
						<kbd>{k}</kbd> {l}
					</span>
				))}
			</footer>
		</div>
	)
}
