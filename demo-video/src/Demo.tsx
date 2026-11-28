import React, { useLayoutEffect, useRef, useState, useEffect } from 'react'
import { AbsoluteFill, Easing, continueRender, delayRender, useCurrentFrame } from 'remotion'
import { loadFont as loadSans } from '@remotion/google-fonts/DMSans'
import { loadFont as loadMono } from '@remotion/google-fonts/GeistMono'
import '../../ui/src/styles.css'
import { APP_H, APP_W, Board } from './Board'
import { DUR, FPS, T } from './timeline.mjs'

document.documentElement.dataset.theme = 'dark'
const sans = loadSans('normal', { weights: ['400', '500', '600'], subsets: ['latin'] })
const mono = loadMono('normal', { weights: ['400', '500', '600'], subsets: ['latin'] })

const BG = '#0b0b0d'
const clamp = (v: number) => Math.max(0, Math.min(1, v))
const lerp = (a: number, b: number, p: number) => a + (b - a) * p
const inOut = Easing.inOut(Easing.cubic)
const whip = Easing.bezier(0.78, 0, 0.16, 1)
const out = Easing.out(Easing.cubic)
const linear = (p: number) => p

type Cam = { t: number; x: number; y: number; z: number; e?: (p: number) => number }
const A = { x: -24, y: -8, z: 2.6 }
const AF = { x: -78, y: -4, z: 2.35 }
const V1 = { x: 704, y: -10, z: 2.2 }
const TYPE = { x: 735, y: 196, z: 3 }
const RESULT = { x: 735, y: -18, z: 3 }
const CAM: Cam[] = [
	{ t: 0, ...A, y: -18 },
	{ t: T.uiIn, ...A, y: -18 },
	{ t: T.whip1[0], ...A, e: linear },
	{ t: T.whip1[1], ...V1, e: whip },
	{ t: T.pushIn[0], ...V1 },
	{ t: T.pushIn[1], ...TYPE },
	{ t: T.pullBack[0], ...TYPE },
	{ t: T.pullBack[1], ...V1 },
	{ t: T.pushBanner[0], ...V1 },
	{ t: T.pushBanner[1], ...RESULT },
	{ t: T.whip2[0], ...RESULT },
	{ t: T.whip2[1], ...AF, e: whip },
	{ t: T.whip3[0], ...AF },
	{ t: T.whip3[1], ...V1, e: whip },
	{ t: DUR, ...V1 },
]

function camAt(t: number) {
	let i = CAM.findIndex((k) => k.t > t)
	if (i <= 0) i = i === 0 ? 1 : CAM.length - 1
	const a = CAM[i - 1]
	const b = CAM[i]
	const p = (b.e ?? inOut)(clamp((t - a.t) / (b.t - a.t)))
	const z = a.z * Math.pow(b.z / a.z, p)
	const cx = lerp(a.x + 960 / a.z, b.x + 960 / b.z, p)
	const cy = lerp(a.y + 540 / a.z, b.y + 540 / b.z, p)
	return { x: cx - 960 / z, y: cy - 540 / z, z, cx }
}

type Key = { t: number; a?: string; x?: number; y?: number; fx?: number; fy?: number; dx?: number; dy?: number; move: number; kind?: 'ibeam'; live?: boolean; e?: (p: number) => number }
const KEYS: Key[] = [
	{ t: 7.2, x: 730, y: 452, move: 0 },
	{ t: T.clickRow - 0.35, a: 'row-lin', fx: 0.6, fy: 0.62, move: 1.15 },
	{ t: T.whip1[1] + 0.05, x: 1215, y: 330, move: 0.72, e: whip },
	{ t: T.clickLog - 0.3, a: 'log', fx: 0.17, fy: 0.6, move: 1.05 },
	{ t: T.clickLog + 0.95, x: 1330, y: 452, move: 0.6 },
	{ t: T.clickEdit - 0.3, a: 'edit', fx: 0.42, fy: 0.62, move: 1.0 },
	{ t: T.selectWord - 0.25, a: 'word', fx: 0.5, fy: 0.5, move: 0.85, kind: 'ibeam' },
	{ t: T.typeStart + 0.3, a: 'word', fx: 0.5, fy: 0.5, dx: 70, dy: 34, move: 0.32, kind: 'ibeam' },
	{ t: T.clickApprove - 0.35, a: 'approve', fx: 0.5, fy: 0.62, move: 0.9 },
	{ t: T.selStart - 0.1, a: 'sel0', fx: 0, fy: 0.5, move: 0.95, kind: 'ibeam' },
	{ t: T.selEnd, a: 'sel1', fx: 0, fy: 0.5, move: T.selEnd - T.selStart, kind: 'ibeam', live: true, e: linear },
	{ t: T.whip2[1] + 0.1, x: 590, y: 236, move: 0.8, e: whip },
	{ t: T.whip3[1] + 0.05, x: 1200, y: 352, move: 0.72, e: whip },
	{ t: T.uiOut - 0.2, a: 'approve', fx: 0.5, fy: 0.62, move: 0.85 },
]
const CLICKS = [T.clickRow, T.clickLog, T.clickEdit, T.selectWord, T.selectWord + 0.16, T.clickApprove]

function Mark({ t, size }: { t: number; size: number }) {
	const draw = inOut(clamp((t - 0.15) / 0.75))
	const bar = out(clamp((t - 0.5) / 0.5))
	const low = out(clamp((t - 0.72) / 0.4))
	const p = clamp((t - 0.95) / 0.5)
	const acc = t < 0.95 ? 0 : 1 + 0.35 * Math.sin(p * Math.PI) * (1 - p)
	const breathe = 0.5 + 0.5 * Math.sin((t - 1.2) * 3.4)
	return (
		<svg viewBox="0 0 24 24" width={size} height={size} fill="none" style={{ overflow: 'visible', color: '#ededf0' }}>
			<rect x="2.5" y="2.5" width="19" height="19" rx="5" stroke="currentColor" strokeWidth="1.6" opacity="0.9" {...(draw < 1 ? { pathLength: 1, strokeDasharray: 1, strokeDashoffset: 1 - draw } : {})} />
			<rect x="6" y={6.5 + 11 * (1 - bar)} width="4.5" height={11 * bar} rx="1.5" fill="currentColor" opacity={0.88 * bar} />
			<rect x="13" y="13.5" width="5" height="4" rx="1.5" fill="currentColor" opacity={0.38 * low} />
			<g style={{ transformOrigin: '15.5px 9px', transform: `scale(${acc})` }}>
				<rect x="13" y="6.5" width="5" height="5" rx="1.5" fill="#5fc48a" opacity={t > 1.2 ? 0.25 * breathe : 0} style={{ transformOrigin: '15.5px 9px', transform: `scale(${1 + 0.9 * breathe})`, filter: 'blur(1.2px)' }} />
				<rect x="13" y="6.5" width="5" height="5" rx="1.5" fill="#5fc48a" />
			</g>
		</svg>
	)
}

function Words({ text, t, at, step = 0.11, style }: { text: string; t: number; at: number; step?: number; style?: React.CSSProperties }) {
	return (
		<div style={style}>
			{text.split(' ').map((w, i) => {
				const p = out(clamp((t - at - i * step) / 0.5))
				return (
					<span key={i} style={{ display: 'inline-block', whiteSpace: 'pre', opacity: p, transform: `translateY(${(1 - p) * 12}px)`, filter: p < 1 ? `blur(${(1 - p) * 5}px)` : undefined }}>
						{w}
						{i < text.split(' ').length - 1 ? ' ' : ''}
					</span>
				)
			})}
		</div>
	)
}

const TITLE: React.CSSProperties = { font: '500 74px/1.14 "DM Sans", sans-serif', letterSpacing: '-0.03em', color: '#ededf0', textAlign: 'center' }

function Intro({ t }: { t: number }) {
	const exit = clamp((t - T.introOut) / 0.25)
	if (exit >= 1) return null
	return (
		<AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', opacity: 1 - exit, transform: `scale(${1 + exit * 0.03})` }}>
			<div style={{ marginBottom: 34, height: 124 }}>
				<Mark t={t} size={124} />
			</div>
			<Words text="Introducing agent-board" t={t} at={1.0} style={TITLE} />
			<Words text="Your agents work. You approve." t={t} at={1.75} style={TITLE} />
			<div style={{ height: 40 }} />
		</AbsoluteFill>
	)
}

function Outro({ t }: { t: number }) {
	const u = t - T.outro
	if (u < 0) return null
	const swap = clamp((t - T.outroSwap) / 0.3)
	const second = out(clamp((t - T.outroSwap - 0.25) / 0.5))
	return (
		<AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', opacity: 1 - clamp((t - (DUR - 0.45)) / 0.4) }}>
			<div style={{ marginBottom: 34, height: 124 }}>
				<Mark t={u + 0.1} size={124} />
			</div>
			<div style={{ position: 'relative', height: 170, width: 1600 }}>
				<div style={{ position: 'absolute', inset: 0, opacity: 1 - swap, transform: `translateY(${-swap * 10}px)` }}>
					<Words text="Queue drafts," t={u} at={0.55} style={TITLE} />
					<Words text="stay in control." t={u} at={0.85} style={TITLE} />
				</div>
				<div style={{ position: 'absolute', inset: 0, opacity: second, transform: `translateY(${(1 - second) * 10}px)` }}>
					<div style={TITLE}>agent-board</div>
					<div style={{ font: '400 30px/1 "Geist Mono", monospace', color: '#a0a0a8', textAlign: 'center', marginTop: 26 }}>github.com/Volpestyle/agent-board</div>
				</div>
			</div>
		</AbsoluteFill>
	)
}

type Line = { at: number; text: string; type?: number; color?: string }
const STRIPS: Array<{ in: number; out: number; tag: string; rows: number; lines: Line[] }> = [
	{
		in: T.agentNotice - 0.12,
		out: T.pushBanner[0] - 0.15,
		tag: 'claude-code',
		rows: 3,
		lines: [
			{ at: T.agentNotice + 0.2, text: '[board] Approved (unblocked): task #41 in #outbox/issues.', color: '#a0a0a8' },
			{ at: T.claim, type: 0.32, text: '$ board claim 41' },
			{ at: T.done, type: 0.62, text: '$ board done 41 "https://github.com/acme/webhooks-api/issues/128#comment-41"' },
		],
	},
	{
		in: T.composeType[0] - 0.3,
		out: T.whip3[1] + 0.3,
		tag: 'WebMCP',
		rows: 2,
		lines: [
			{ at: T.composeType[0], type: T.composeType[1] - T.composeType[0], text: 'board_compose_view({ name: "Issue 128", tickets: ["#128"] })' },
			{ at: T.composed, text: '→ { ok: true, viewId: "issue-128" }', color: '#a0a0a8' },
			{ at: T.focusType[0], type: T.focusType[1] - T.focusType[0], text: 'board_current_focus()' },
			{ at: T.focused, text: '→ { view: "custom:issue-128", ticket: "#128", … }', color: '#a0a0a8' },
			{ at: T.presentType[0], type: T.presentType[1] - T.presentType[0], text: 'board_present({ ticket: "#128", view: "outbox/pr", editDraft: true })' },
			{ at: T.presented, text: '→ { ok: true, selectedId: "42", view: "ch:outbox/pr" }', color: '#a0a0a8' },
		],
	},
]

const SUBS: Array<[number, number, string]> = [
	[T.uiIn + 0.5, T.whip1[0], 'Agents queue drafts and alerts locally.'],
	[T.whip1[1] + 0.1, T.scrollUp[1] + 0.1, 'Inspect screenshots, video, and logs inline.'],
	[T.clickEdit - 0.25, T.clickApprove + 0.2, 'Edit copy in draft mode, then approve.'],
	[T.agentNotice, T.whip2[0], 'Approval wakes the live agent pane to publish.'],
	[T.whip2[1], T.presentType[0] - 0.15, 'Agents compose views live via WebMCP.'],
	[T.presentType[0] + 0.1, T.uiOut, 'And open your next draft, ready for review.'],
]

function Sub({ t }: { t: number }) {
	const s = SUBS.find(([a, b]) => t >= a && t < b + 0.2)
	if (!s) return null
	const p = out(clamp((t - s[0]) / 0.3)) * (1 - clamp((t - s[1]) / 0.2))
	return (
		<div style={{ position: 'absolute', left: 0, right: 0, bottom: 28, display: 'flex', justifyContent: 'center', opacity: p, transform: `translateY(${(1 - p) * 8}px)` }}>
			<div style={{ font: '500 34px/1.25 "DM Sans", sans-serif', letterSpacing: '-0.01em', color: '#ededf0', background: 'rgba(16,16,18,0.8)', border: '1.5px solid rgba(255,255,255,0.07)', borderRadius: 999, padding: '11px 30px 12px', backdropFilter: 'blur(14px)' }}>{s[2]}</div>
		</div>
	)
}

function Strip({ t }: { t: number }) {
	const s = STRIPS.find((x) => t >= x.in && t < x.out + 0.3)
	if (!s) return null
	const p = out(clamp((t - s.in) / 0.35)) * (1 - clamp((t - s.out) / 0.25))
	return (
		<div style={{ position: 'absolute', left: 0, right: 0, bottom: 108, display: 'flex', justifyContent: 'center', opacity: p, transform: `translateY(${(1 - p) * 36}px)` }}>
			<div style={{ width: 1420, background: '#101012', border: '2px solid #1f1f23', borderRadius: 22, padding: '20px 30px 22px', boxShadow: '0 30px 80px rgba(0,0,0,0.55)', font: '400 28px/1.62 "Geist Mono", monospace', color: '#ededf0' }}>
				<div style={{ display: 'flex', alignItems: 'center', gap: 12, font: '500 18px/1 "Geist Mono", monospace', color: '#66666e', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 12 }}>
					<span style={{ width: 11, height: 11, borderRadius: 6, background: '#5fc48a' }} />
					<span>agent pane t4k2</span>
					<span style={{ marginLeft: 'auto' }}>{s.tag}</span>
				</div>
				<div style={{ maxHeight: 45.4 * s.rows, overflow: 'hidden', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}>
					{s.lines.map((l, i) => {
						const from = l.type ? l.at - 0.2 : l.at
						if (t < from) return null
						const typing = l.type ? clamp((t - l.at) / l.type) : 1
						const n = Math.ceil(typing * l.text.length)
						const h = out(clamp((t - from) / 0.22))
						return (
							<div key={i} style={{ height: 45.4 * h, flexShrink: 0, opacity: h, overflow: 'hidden', whiteSpace: 'pre', color: l.color }}>
								{l.text.slice(0, n)}
								{typing < 1 && <span style={{ display: 'inline-block', width: 15, height: 30, background: '#ededf0', verticalAlign: -5, marginLeft: 2 }} />}
							</div>
						)
					})}
				</div>
			</div>
		</div>
	)
}

function CursorShape({ kind }: { kind?: 'ibeam' }) {
	if (kind === 'ibeam')
		return (
			<svg width="28" height="52" viewBox="0 0 14 26" style={{ position: 'absolute', left: -14, top: -26, filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.7))' }}>
				<path d="M3 2.5c2 0 4 .6 4 2.6v15.8c0 2-2 2.6-4 2.6M11 2.5c-2 0-4 .6-4 2.6M11 23.5c-2 0-4-.6-4-2.6M5 13h4" fill="none" stroke="#0b0b0d" strokeWidth="3.2" strokeLinecap="round" />
				<path d="M3 2.5c2 0 4 .6 4 2.6v15.8c0 2-2 2.6-4 2.6M11 2.5c-2 0-4 .6-4 2.6M11 23.5c-2 0-4-.6-4-2.6M5 13h4" fill="none" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" />
			</svg>
		)
	return (
		<svg width="40" height="58" viewBox="0 0 14 20.5" style={{ position: 'absolute', left: -3, top: -3, filter: 'drop-shadow(0 3px 5px rgba(0,0,0,0.55))' }}>
			<path d="M1 1v15.6l3.9-3.7 2.9 6.6 2.5-1.1-2.9-6.4h5.4z" fill="#0b0b0d" stroke="#fff" strokeWidth="1.15" strokeLinejoin="round" />
		</svg>
	)
}

export function Demo() {
	const frame = useCurrentFrame()
	const t = frame / FPS
	const [ready, setReady] = useState(false)
	const [handle] = useState(() => delayRender('fonts'))
	useEffect(() => {
		Promise.all([sans.waitUntilDone(), mono.waitUntilDone()])
			.then(() => document.fonts.ready)
			.then(() => {
				setReady(true)
				continueRender(handle)
			})
	}, [handle])

	const cam = camAt(t)
	const prev = camAt(t - 1 / FPS)
	const blur = Math.min(84, Math.max(0, Math.abs(cam.cx - prev.cx) * cam.z * 0.26 - 9))
	const uiP = out(clamp((t - T.uiIn) / 0.4)) * (1 - clamp((t - T.uiOut) / 0.25))
	const z = cam.z * (0.965 + 0.035 * out(clamp((t - T.uiIn) / 0.7)))
	const tx = 960 - (cam.x + 960 / cam.z - 0) * z
	const ty = 540 - (cam.y + 540 / cam.z) * z

	let ki = KEYS.findIndex((k) => k.t > t)
	if (ki < 0) ki = KEYS.length
	const k0 = KEYS[Math.max(0, ki - 1)]
	const k1 = KEYS[Math.min(KEYS.length - 1, ki)]
	const ghosts = useRef<HTMLDivElement>(null)
	const cursor = useRef<HTMLDivElement>(null)
	const [kind, setKind] = useState<'ibeam' | undefined>(undefined)

	useLayoutEffect(() => {
		const root = ghosts.current
		const el = cursor.current
		if (!root || !el || !ready) return
		const base = root.getBoundingClientRect()
		const s = base.width / APP_W
		const pos = (k: Key, g: number) => {
			if (!k.a) return { x: k.x!, y: k.y! }
			const node = root.querySelector(`[data-g="${g}"] [data-a="${k.a}"]`)
			if (!node) throw new Error(`cursor anchor "${k.a}" missing at t=${k.t}`)
			const r = node.getBoundingClientRect()
			return {
				x: (r.left - base.left) / s + (r.width / s) * (k.fx ?? 0.5) + (k.dx ?? 0),
				y: (r.top - base.top) / s + (r.height / s) * (k.fy ?? 0.5) + (k.dy ?? 0),
			}
		}
		const p0 = pos(k0, 0)
		const p1 = pos(k1, 1)
		const raw = k1 === k0 || k1.move === 0 ? (t >= k1.t ? 1 : 0) : clamp((t - (k1.t - k1.move)) / k1.move)
		const p = k1.live && raw > 0 ? 1 : (k1.e ?? inOut)(raw)
		const arc = Math.sin(raw * Math.PI) * Math.min(26, Math.hypot(p1.x - p0.x, p1.y - p0.y) * 0.06)
		const x = lerp(p0.x, p1.x, p)
		const y = lerp(p0.y, p1.y, p) + (k1.e === linear ? 0 : arc)
		const down = CLICKS.some((c) => t >= c - 0.03 && t < c + 0.08)
		el.style.transform = `translate(${(x - cam.x) * cam.z}px, ${(y - cam.y) * cam.z}px) scale(${down ? 0.86 : 1})`
		const nextKind = raw > 0.72 ? k1.kind : k0.kind
		if (nextKind !== kind) setKind(nextKind)
	})

	const cursorOn = t >= 7.2 ? 1 - clamp((t - T.uiOut) / 0.2) : 0
	const ui = t >= T.uiIn - 0.1 && t < T.uiOut + 0.3

	return (
		<AbsoluteFill style={{ background: BG, fontFamily: '"DM Sans", sans-serif' }}>
			<svg width="0" height="0" style={{ position: 'absolute' }}>
				<filter id="mb" x="-5%" y="-5%" width="110%" height="110%" colorInterpolationFilters="sRGB">
					<feGaussianBlur stdDeviation={`${blur} 0`} />
				</filter>
			</svg>
			{ready && ui && (
				<>
					<div ref={ghosts} style={{ position: 'absolute', left: 0, top: 0, width: APP_W, height: APP_H, visibility: 'hidden' }}>
						<div data-g="0" style={{ position: 'absolute', left: 0, top: 0 }}>
							<Board t={k0.t} />
						</div>
						<div data-g="1" style={{ position: 'absolute', left: 0, top: 0 }}>
							<Board t={k1.live ? Math.min(t, k1.t) : k1.t} />
						</div>
					</div>
					<AbsoluteFill style={{ overflow: 'hidden', opacity: uiP, filter: blur > 0.7 ? 'url(#mb)' : undefined }}>
						<div style={{ position: 'absolute', left: 0, top: 0, transformOrigin: '0 0', transform: `translate(${tx}px, ${ty}px) scale(${z})` }}>
							<Board t={t} />
						</div>
					</AbsoluteFill>
					<div ref={cursor} style={{ position: 'absolute', left: 0, top: 0, width: 0, height: 0, opacity: cursorOn, transformOrigin: '0 0' }}>
						<CursorShape kind={kind} />
					</div>
					<div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 190, background: `linear-gradient(to top, ${BG} 56%, rgba(11,11,13,0))`, opacity: uiP }} />
					<Strip t={t} />
					<Sub t={t} />
					<div style={{ position: 'absolute', right: 40, bottom: 30, font: '400 19px/1 "DM Sans", sans-serif', color: '#66666e', opacity: uiP }}>Illustrative example</div>
				</>
			)}
			{ready && <Intro t={t} />}
			{ready && <Outro t={t} />}
		</AbsoluteFill>
	)
}
