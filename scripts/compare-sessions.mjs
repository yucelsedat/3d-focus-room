#!/usr/bin/env node
// Agent Setups ↔ VS Code karşılaştırması: aynı proje fikri iki yolda geliştirilir,
// bu betik iki tarafın TOPLAM token tüketimini, tahmini kota puanını ve süresini
// Claude Code'un kendi transcript'lerinden (~/.claude/projects/<slug>/*.jsonl) hesaplar.
//
// İki taraf da aynı kaynaktan sayılır (VS Code eklentisi ve Focus Room'un `claude -p`
// süreçleri aynı JSONL'u yazar) → ölçüm aracı farkı yok. Kota puanı bench'lerle aynı
// formül (server/quotaLedger.js pointsFor, model ailesine göre).
//
// Kullanım:
//   1) Başlamadan önce:  node scripts/compare-sessions.mjs --snapshot data/bench/kars-once.json
//   2) Bitince:
//      node scripts/compare-sessions.mjs \
//        --vscode /home/sedat/projects/GAMES/vsc-karsilastirma/proje \
//        --room 1795977360691 --usage-before data/bench/kars-once.json \
//        [--since 2026-11-30T10:00] [--until 2026-11-30T18:00] [--sessions] [--json çıktı.json]
//
//   --vscode        VS Code'da açılan proje klasörü (alt ajan transcript'leri dahil)
//   --room          Focus Room oda kimliği: oda klasörü + görev worktree'leri (transcript'ler)
//   --usage-before  1. adımdaki anlık görüntü: transcript yazmayan doğrulayıcı / önerici /
//                   tur planlayıcı çağrıları usage-daily.json farkından eklenir
//   --since/--until pencere dışındaki API istekleri sayılmaz (yerel saat kabul edilir)
//
// Süre iki türlü: "duvar" = ilk istek → son yanıt; "aktif" = modelin/araçların çalıştığı
// aralıkların birleşimi (kullanıcının düşünme/onay beklemesi hariç; paralel worker'lar
// üst üste sayılmaz).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_WEIGHTS, modelFamily, pointsFor } from '../server/quotaLedger.js'

const PROJECTS = path.join(os.homedir(), '.claude', 'projects')
const arg = (n, d = null) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d }
const slug = (p) => path.resolve(p).replace(/[^a-zA-Z0-9]/g, '-')
const since = arg('since') ? new Date(arg('since')).getTime() : -Infinity
const until = arg('until') ? new Date(arg('until')).getTime() : Infinity
const inWin = (t) => t >= since && t <= until

function jsonlFiles(dir) {
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...jsonlFiles(p))
    else if (e.name.endsWith('.jsonl')) out.push(p)
  }
  return out
}

// Bir transcript: API istekleri (message.id ile tekil; akışta aynı mesaj blok başına
// tekrar yazılır, son kopya tam usage'ı taşır) + aktiflik aralıkları.
function readTranscript(file) {
  const reqs = new Map()
  const events = []          // { t, kind: 'prompt' | 'work' }
  let firstPrompt = ''
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue
    let e; try { e = JSON.parse(line) } catch { continue }
    const t = Date.parse(e.timestamp || '')
    if (!Number.isFinite(t)) continue
    if (e.type === 'assistant' && e.message?.usage) {
      const id = e.message.id || e.requestId || `${file}:${t}`
      reqs.set(id, { t, model: e.message.model, u: e.message.usage })
      events.push({ t, kind: 'work' })
    } else if (e.type === 'user') {
      const c = e.message?.content
      const isToolResult = Array.isArray(c) && c.some(b => b?.type === 'tool_result')
      events.push({ t, kind: isToolResult ? 'work' : 'prompt' })
      if (!isToolResult && !firstPrompt) firstPrompt = typeof c === 'string' ? c : (c?.find?.(b => b.type === 'text')?.text || '')
    }
  }
  return { file, reqs: [...reqs.values()].filter(r => inWin(r.t)), events: events.filter(ev => inWin(ev.t)), firstPrompt }
}

// Aktif aralıklar: her "prompt" yeni bir tur açar; tur, sonraki prompt'tan önceki son
// iş olayında biter. Kullanıcının mesaj yazarken geçen süresi sayılmaz.
function activeIntervals(events) {
  const ev = [...events].sort((a, b) => a.t - b.t)
  const out = []
  let start = null, last = null
  for (const e of ev) {
    if (e.kind === 'prompt') { if (start != null && last > start) out.push([start, last]); start = e.t; last = e.t }
    else { if (start == null) start = e.t; last = e.t }
  }
  if (start != null && last > start) out.push([start, last])
  return out
}
function unionMs(intervals) {
  const s = [...intervals].sort((a, b) => a[0] - b[0])
  let total = 0, cur = null
  for (const [a, b] of s) {
    if (!cur || a > cur[1]) { if (cur) total += cur[1] - cur[0]; cur = [a, b] }
    else cur[1] = Math.max(cur[1], b)
  }
  if (cur) total += cur[1] - cur[0]
  return total
}

function summarize(name, transcripts) {
  const byModel = {}
  const tot = { requests: 0, input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheWrite: 0, cacheRead: 0, output: 0, thinking: 0 }
  let points = 0, tMin = Infinity, tMax = -Infinity
  const intervals = []
  const sessions = []
  for (const tr of transcripts) {
    if (!tr.reqs.length) continue
    let sp = 0
    for (const { t, model, u } of tr.reqs) {
      const cw = u.cache_creation_input_tokens || 0
      const c1h = u.cache_creation?.ephemeral_1h_input_tokens || 0
      const row = { input: u.input_tokens || 0, cacheWrite: cw, cacheRead: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 }
      const m = model || 'unknown'
      const bm = byModel[m] || (byModel[m] = { requests: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, points: 0 })
      const p = pointsFor(row, modelFamily(m), DEFAULT_WEIGHTS)
      bm.requests++; bm.points += p; for (const k of ['input', 'cacheWrite', 'cacheRead', 'output']) bm[k] += row[k]
      tot.requests++; tot.input += row.input; tot.cacheWrite += cw; tot.cacheWrite1h += c1h; tot.cacheWrite5m += cw - c1h
      tot.cacheRead += row.cacheRead; tot.output += row.output; tot.thinking += u.output_tokens_details?.thinking_tokens || 0
      points += p; sp += p
      tMin = Math.min(tMin, t); tMax = Math.max(tMax, t)
    }
    intervals.push(...activeIntervals(tr.events))
    sessions.push({ file: path.relative(PROJECTS, tr.file), requests: tr.reqs.length, points: sp, prompt: tr.firstPrompt.slice(0, 70).replace(/\s+/g, ' ') })
  }
  tot.processed = tot.input + tot.cacheWrite + tot.cacheRead + tot.output
  return { name, totals: tot, points, byModel, wallMs: tMax > tMin ? tMax - tMin : 0, activeMs: unionMs(intervals), start: tMin, end: tMax, sessions }
}

function collectVscode(dir) {
  const files = jsonlFiles(path.join(PROJECTS, slug(dir)))
  return files.map(readTranscript)
}
function collectRoom(roomId) {
  const dirs = fs.readdirSync(PROJECTS).filter(d =>
    d.endsWith(`room-projects-room-${roomId}`) || d.includes(`worktrees-room-${roomId}-`))
  const files = dirs.flatMap(d => jsonlFiles(path.join(PROJECTS, d)))
  return { dirs, transcripts: files.map(readTranscript) }
}

// Transcript YAZMAYAN tek atışlık çağrılar (spawnProfiles: --no-session-persistence):
// doğrulayıcı, önerici/yeniden değerlendirme, tur planlayıcı, mimar. Bunlar yalnız
// sunucunun data/usage-daily.json'unda (gün → tür) var; oda kırılımı yok. Bu yüzden
// başlamadan önce alınan anlık görüntüyle FARK alınır — ölçüm sırasında başka odada
// Agent Setups kullanılmamalı.
const ONE_SHOT_TYPES = ['verify', 'roomenv-propose', 'round-plan', 'architect', 'orchestrate']
const USAGE_FILE = process.env.USAGE_FILE || path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'data', 'usage-daily.json')
function oneShotDelta(beforeFile) {
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return {} } }
  const before = read(beforeFile), after = read(USAGE_FILE)
  const out = {}
  for (const [day, types] of Object.entries(after)) for (const ty of ONE_SHOT_TYPES) {
    const a = types?.[ty]; if (!a) continue
    const b = before?.[day]?.[ty] || {}
    const d = out[ty] || (out[ty] = { calls: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, quotaPoints: 0 })
    for (const key of Object.keys(d)) d[key] += Math.max(0, (a[key] || 0) - (b[key] || 0))
  }
  for (const ty of Object.keys(out)) if (!out[ty].calls) delete out[ty]
  return out
}
function addOneShots(r, delta) {
  for (const [ty, d] of Object.entries(delta)) {
    const t = r.totals
    t.requests += d.calls; t.input += d.input; t.cacheWrite += d.cacheWrite; t.cacheWrite5m += d.cacheWrite
    t.cacheRead += d.cacheRead; t.output += d.output
    t.processed += d.input + d.cacheWrite + d.cacheRead + d.output
    r.points += d.quotaPoints
    r.byModel[`(tek atış) ${ty}`] = { requests: d.calls, input: d.input, cacheWrite: d.cacheWrite, cacheRead: d.cacheRead, output: d.output, points: d.quotaPoints }
  }
}

const k = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n)
const dur = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 3600)}s ${Math.floor(s % 3600 / 60)}dk ${s % 60}sn` }

function print(r) {
  const t = r.totals
  console.log(`\n== ${r.name}`)
  if (!t.requests) { console.log('  (pencerede API isteği yok)'); return }
  console.log(`  zaman      ${new Date(r.start).toLocaleString('tr-TR')} → ${new Date(r.end).toLocaleString('tr-TR')}`)
  console.log(`  süre       duvar ${dur(r.wallMs)} · aktif ${dur(r.activeMs)}`)
  console.log(`  istek      ${t.requests} API isteği, ${r.sessions.length} transcript`)
  console.log(`  token      çıktı ${k(t.output)} (düşünme ${k(t.thinking)}) · cache yazma ${k(t.cacheWrite)} (5dk ${k(t.cacheWrite5m)} / 1sa ${k(t.cacheWrite1h)}) · cache okuma ${k(t.cacheRead)} · girdi ${k(t.input)}`)
  console.log(`  işlenen    ${k(t.processed)} token toplam`)
  console.log(`  kota       ~%${r.points.toFixed(4)} haftalık (tahmin, quotaLedger)`)
  for (const [m, v] of Object.entries(r.byModel).sort((a, b) => b[1].points - a[1].points))
    console.log(`    ${m.padEnd(22)} ${String(v.requests).padStart(4)} istek · çıktı ${k(v.output).padStart(6)} · yazma ${k(v.cacheWrite).padStart(6)} · okuma ${k(v.cacheRead).padStart(7)} · %${v.points.toFixed(4)}`)
}

if (arg('snapshot')) {
  fs.mkdirSync(path.dirname(path.resolve(arg('snapshot'))), { recursive: true })
  fs.copyFileSync(USAGE_FILE, arg('snapshot'))
  console.log(`anlık görüntü: ${path.resolve(arg('snapshot'))} (${new Date().toISOString()})`)
  process.exit(0)
}
const vsDir = arg('vscode'), roomId = arg('room')
if (!vsDir && !roomId) {
  console.error('Kullanım: node scripts/compare-sessions.mjs --vscode <klasör> --room <odaId> [--since ISO] [--until ISO] [--json dosya]')
  process.exit(1)
}
const results = []
if (vsDir) results.push(summarize(`VS Code · ${vsDir}`, collectVscode(vsDir)))
if (roomId) {
  const { dirs, transcripts } = collectRoom(roomId)
  const before = arg('usage-before')
  const r = summarize(`Agent Setups · oda ${roomId} (${dirs.length} klasör${before ? ' + tek atışlık çağrılar' : ', tek atışlık çağrılar HARİÇ'})`, transcripts)
  if (before) addOneShots(r, oneShotDelta(before))
  results.push(r)
}
results.forEach(print)
if (results.length === 2 && results[0].points && results[1].points) {
  const [v, a] = results
  console.log(`\n== Oran (Agent Setups / VS Code)`)
  console.log(`  kota ×${(a.points / v.points).toFixed(2)} · işlenen token ×${(a.totals.processed / v.totals.processed).toFixed(2)} · çıktı ×${(a.totals.output / v.totals.output).toFixed(2)} · aktif süre ×${(a.activeMs / v.activeMs).toFixed(2)} · duvar ×${(a.wallMs / v.wallMs).toFixed(2)}`)
}
if (process.argv.includes('--sessions')) for (const r of results) {
  console.log(`\n-- ${r.name} transcript'leri`)
  for (const s of r.sessions) console.log(`  %${s.points.toFixed(4)} ${String(s.requests).padStart(4)} ist · ${s.file}\n      "${s.prompt}"`)
}
if (arg('json')) fs.writeFileSync(arg('json'), JSON.stringify(results, null, 2))
