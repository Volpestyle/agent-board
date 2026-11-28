// Mixes real tactile mechanical keyboard + mouse click samples with restrained transitions into out/audio.wav.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DUR, T, typeTimes } from './src/timeline.mjs'

const SR = 48000
const N = Math.ceil(DUR * SR)
const L = new Float32Array(N)
const R = new Float32Array(N)
const TAU = Math.PI * 2

let seed = 17
const rnd = () => {
	seed |= 0
	seed = (seed + 0x6d2b79f5) | 0
	let x = Math.imul(seed ^ (seed >>> 15), 1 | seed)
	x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
	return ((x ^ (x >>> 14)) >>> 0) / 4294967296
}
const noise = () => rnd() * 2 - 1

function loadWav(path) {
	const buf = readFileSync(path)
	const dataIdx = buf.indexOf(Buffer.from('data'))
	const byteLen = buf.readUInt32LE(dataIdx + 4)
	const frames = byteLen / 4
	const l = new Float32Array(frames)
	const r = new Float32Array(frames)
	for (let i = 0; i < frames; i++) {
		l[i] = buf.readInt16LE(dataIdx + 8 + i * 4) / 32768
		r[i] = buf.readInt16LE(dataIdx + 10 + i * 4) / 32768
	}
	return { l, r }
}

const sfxDir = new URL('./sfx', import.meta.url).pathname
const loadBank = (prefix) =>
	readdirSync(sfxDir)
		.filter((f) => f.startsWith(prefix) && f.endsWith('.wav'))
		.sort()
		.map((f) => loadWav(join(sfxDir, f)))

const KEYS = loadBank('key_')
const ENTERS = loadBank('enter_')
const CLICKS = loadBank('click_')

function stamp(sample, t, gain = 1, pan = 0, speed = 1) {
	const start = Math.round(t * SR)
	const outLen = Math.floor(sample.l.length / speed)
	const lg = gain * (1 - Math.max(0, pan))
	const rg = gain * (1 + Math.min(0, pan))
	for (let i = 0; i < outLen; i++) {
		const idx = start + i
		if (idx < 0 || idx >= N) continue
		const pos = i * speed
		const k = Math.floor(pos)
		const frac = pos - k
		const k1 = Math.min(sample.l.length - 1, k + 1)
		const sl = sample.l[k] * (1 - frac) + sample.l[k1] * frac
		const sr = sample.r[k] * (1 - frac) + sample.r[k1] * frac
		L[idx] += sl * lg
		R[idx] += sr * rg
	}
}

let keyIdx = 0
let clickIdx = 0
let enterIdx = 0

function playKey(t, gain = 0.78) {
	const s = KEYS[keyIdx++ % KEYS.length]
	const jitter = (rnd() - 0.5) * 0.008
	const pitch = 0.96 + rnd() * 0.08
	const pan = (rnd() - 0.5) * 0.22
	stamp(s, t + jitter, gain * (0.88 + rnd() * 0.24), pan, pitch)
}

function playEnter(t, gain = 0.92) {
	const s = ENTERS[enterIdx++ % ENTERS.length]
	stamp(s, t, gain, (rnd() - 0.5) * 0.1, 0.98 + rnd() * 0.04)
}

function playClick(t, gain = 0.85) {
	const s = CLICKS[clickIdx++ % CLICKS.length]
	stamp(s, t, gain, (rnd() - 0.5) * 0.12, 0.98 + rnd() * 0.04)
}

function add(t, len, gain, pan, fn) {
	const start = Math.round(t * SR)
	const n = Math.round(len * SR)
	for (let i = 0; i < n && start + i < N; i++) {
		if (start + i < 0) continue
		const v = fn(i / SR, i) * gain
		L[start + i] += v * (1 - Math.max(0, pan))
		R[start + i] += v * (1 + Math.min(0, pan))
	}
}

function whoosh(t0, t1, gain) {
	const len = t1 - t0
	let low = 0
	let band = 0
	add(t0, len, gain, 0, (tt) => {
		const p = tt / len
		const fc = 280 + 1300 * Math.sin(Math.PI * p) ** 2
		const f = 2 * Math.sin((Math.PI * fc) / SR)
		low += f * band
		const high = noise() - low - 0.92 * band
		band += f * high
		return band * Math.sin(Math.PI * p) ** 2
	})
}

function pad(t0, t1, gain) {
	const len = t1 - t0
	const notes = [110, 164.81, 220, 277.18]
	add(t0, len, gain, 0, (tt) => {
		const env = Math.min(1, tt / 1.4) * Math.min(1, (len - tt) / 1.0)
		let v = 0
		notes.forEach((f, i) => {
			v += Math.sin(TAU * f * tt + i) * (1 / (i + 1.8)) * (0.85 + 0.15 * Math.sin(TAU * (0.1 + i * 0.03) * tt))
		})
		return v * env * env
	})
}

const softTone = (t, f, decay, gain) =>
	add(t, decay * 5, gain, 0, (tt) => Math.sin(TAU * f * tt) * Math.exp(-tt / decay) * Math.min(1, tt / 0.008))

function typingBurst(t0, len, step = 0.062, gain = 0.68, withEnter = true) {
	let t = t0
	while (t < t0 + len - step * 0.6) {
		playKey(t, gain)
		t += step * (0.82 + rnd() * 0.36)
	}
	if (withEnter) playEnter(t0 + len, gain * 1.1)
}

// Intro / outro whisper pad
pad(0.15, T.uiIn + 0.35, 0.032)
pad(T.outro - 0.2, DUR - 0.05, 0.032)

// Subtle airy whip-pan whooshes (kept quiet so tactile clicks/keys lead)
whoosh(T.introOut - 0.05, T.uiIn + 0.35, 0.055)
whoosh(T.uiOut - 0.1, T.outro + 0.3, 0.055)
for (const [a, b] of [T.whip1, T.whip2, T.whip3]) whoosh(a - 0.05, b + 0.1, 0.11)

// Subtle UI arrival pulses as agents queue items in the feed (non-keyboard)
;[T.arrLin, T.arrMr, T.arrAlert].forEach((t, i) => softTone(t + 0.04, 392 + i * 52, 0.055, 0.052))

// Crisp real mouse clicks on human UI interactions
;[T.clickRow, T.clickLog, T.clickEdit, T.clickApprove].forEach((t) => playClick(t, 0.92))
playClick(T.selectWord, 0.72)
playClick(T.selectWord + 0.16, 0.72)
playClick(T.selStart, 0.42)

// Real creamy mechanical keyboard typing ONLY when the user edits draft copy ("on staging")
typeTimes.forEach((t, i) => {
	if (i === typeTimes.length - 1) playEnter(t + 0.09, 0.78)
	playKey(t, 0.92)
})

// Subtle non-keyboard UI cues for autonomous agent activity (wake, claim, completion, WebMCP)
softTone(T.agentNotice, 440, 0.05, 0.045)
softTone(T.claimed, 523.25, 0.05, 0.045)
;[523.25, 659.25, 783.99].forEach((f, i) => softTone(T.completed + i * 0.06, f, 0.35 - i * 0.05, 0.06))
softTone(T.composed, 587.33, 0.08, 0.058)
softTone(T.composed + 0.055, 783.99, 0.1, 0.048)
softTone(T.focused, 523.25, 0.05, 0.042)
softTone(T.whip3[1], 659.25, 0.09, 0.055)

let peak = 0
for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]))
const norm = 0.72 / Math.max(peak, 1e-6)
const buf = Buffer.alloc(44 + N * 4)
buf.write('RIFF', 0)
buf.writeUInt32LE(36 + N * 4, 4)
buf.write('WAVEfmt ', 8)
buf.writeUInt32LE(16, 16)
buf.writeUInt16LE(1, 20)
buf.writeUInt16LE(2, 22)
buf.writeUInt32LE(SR, 24)
buf.writeUInt32LE(SR * 4, 28)
buf.writeUInt16LE(4, 32)
buf.writeUInt16LE(16, 34)
buf.write('data', 36)
buf.writeUInt32LE(N * 4, 40)
for (let i = 0; i < N; i++) {
	buf.writeInt16LE(Math.round(Math.tanh(L[i] * norm) * 32767), 44 + i * 4)
	buf.writeInt16LE(Math.round(Math.tanh(R[i] * norm) * 32767), 46 + i * 4)
}
writeFileSync(new URL('./out/audio.wav', import.meta.url), buf)
console.log(`audio.wav written with real keyboard/click samples (keys=${KEYS.length}, enters=${ENTERS.length}, clicks=${CLICKS.length}, peak=${peak.toFixed(3)})`)
