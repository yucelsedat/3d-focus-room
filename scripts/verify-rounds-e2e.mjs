// Agent Setups değişiklik turu — uçtan uca API kontrolü (DEGISIKLIK-TURU-PLAN.md Aşama 1).
// Çalışan bir sunucuya karşı koşar; '__bench__' odasını kullanır (bench.mjs ile aynı oda).
//
//   node scripts/verify-rounds-e2e.mjs [--base http://localhost:5099]         # model çağrısı YOK
//   node scripts/verify-rounds-e2e.mjs --base http://localhost:5099 --run     # + 1 gerçek direct tur
//
// Model çağırmayan kısım: temel koşu sahte bir recall ile "bitmiş" sayılır (planKey sunucunun
// envManifest anahtarıyla aynı yoldan hesaplanır); kapılar, tur kaydı ve durum uç noktası sınanır.
// --run: tur 1 (bugfix) gerçekten koşar (Sonnet worker + Haiku verify), sonra tur 2 açılır.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as RoomEnv from '../server/roomEnv.js'
import { CHANGE_REQUESTS } from './bench-scenarios.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argOf = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d }
const BASE = argOf('base', 'http://localhost:5099')
const RUN = process.argv.includes('--run')

async function call(method, url, body) {
  const r = await fetch(BASE + url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  let j = null
  try { j = await r.json() } catch {}
  return { status: r.status, body: j }
}
const ok = async (method, url, body) => {
  const r = await call(method, url, body)
  if (r.status >= 400) throw new Error(`${method} ${url} → ${r.status}: ${JSON.stringify(r.body)}`)
  return r.body
}
let passed = 0
const check = (name, cond, extra = '') => { assert.ok(cond, `${name} ${extra}`); passed++; console.log(`  ✓ ${name}`) }

const AGENT = `---\nname: gelistirici\ndescription: Pomodoro sayacının geliştiricisi\nmodel: sonnet\n---\nSen bu küçük web projesinin geliştiricisisin. Vanilla JS, bağımlılık yok; mantık timer.js'te, DOM app.js'te. Değişiklikleri hedefli Edit'le yap, testleri (npm test) yeşil tut.\n`
const PLAN = {
  stack: ['vanilla-js'],
  goal: 'index.html, app.js, timer.js ve style.css mevcut; npm test 0 ile çıkıyor.',
  tasks: [{ id: 'GEL-01', agent: 'gelistirici', text: 'Pomodoro sayacını kur', dependsOn: [], owns: ['index.html', 'app.js', 'timer.js', 'style.css'] }],
}

// server.js envManifest() anahtarının aynısı (plan değişince eski koşu geçersiz sayılır).
function envKey(dir) {
  const env = RoomEnv.readEnv(dir)
  const modelOf = (c) => (/^model:\s*(\S+)/m.exec(/^---\r?\n([\s\S]*?)\r?\n---/.exec(c || '')?.[1] || '')?.[1] || 'sonnet').replace(/["']/g, '')
  const team = env.agents.map(a => ({ role: a.name, model: modelOf(a.content), n: env.plan.tasks.filter(t => t.agent === a.name).length })).filter(t => t.n)
  return createHash('sha1').update(JSON.stringify({ g: env.plan.goal, t: env.plan.tasks, a: team.map(t => [t.role, t.model]) })).digest('hex').slice(0, 16)
}

async function main() {
  console.log(`[e2e] base=${BASE} run=${RUN}`)
  const rooms = await ok('GET', '/api/rooms')
  const prev = rooms.find(r => r.name !== '__bench__') || null
  let bench = rooms.find(r => r.name === '__bench__') || await ok('POST', '/api/rooms', { name: '__bench__' })
  await ok('POST', `/api/rooms/${bench.id}/activate`)
  const dir = path.join(ROOT, 'room-projects', String(bench.id))
  let mediaId = null
  try {
    // Temiz oda: eski roomenv tile'ı sil, klasörü seed'le baştan kur.
    for (const m of await ok('GET', '/api/media')) if (m.type === 'roomenv') await ok('DELETE', `/api/media/${m.id}`)
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(path.join(ROOT, 'room-projects', '.worktrees', String(bench.id)), { recursive: true, force: true })
    fs.mkdirSync(dir, { recursive: true })
    fs.cpSync(path.join(ROOT, 'bench', 'fixtures', 'change-seed'), dir, { recursive: true })

    const tile = await ok('POST', '/api/roomenv', { tileId: `e2e-${Date.now()}`, position: '[0,0,0]', rotation: '[0,0,0,"XYZ"]' })
    mediaId = tile.id
    await ok('PUT', `/api/roomenv/${mediaId}`, {
      idea: 'Tek sayfalık Pomodoro sayacı', claudeMd: '# Pomodoro\nVanilla JS sayaç. Test: npm test.\n',
      rules: [], mcp: [], skills: [], agents: [{ name: 'gelistirici', content: AGENT }], plan: PLAN,
    })
    console.log(`[e2e] oda=${bench.id} tile=${mediaId}`)

    // 1) Temel plan koşmadan değişiklik istenemez.
    let r = await call('POST', `/api/roomenv/${mediaId}/change`, { request: CHANGE_REQUESTS.bugfix })
    check('koşu yokken değişiklik → 400', r.status === 400, JSON.stringify(r.body))

    // Temel koşuyu "bitmiş" say: recall + planKey (sunucunun yazacağı biçimde).
    const key = envKey(dir)
    fs.mkdirSync(path.join(dir, '.recall'), { recursive: true })
    fs.writeFileSync(path.join(dir, '.recall', `${mediaId}.json`), JSON.stringify({
      mediaId: String(mediaId), goal: PLAN.goal, iteration: 1, maxIterations: 4, status: 'met',
      lastCheck: { met: true, reason: 'sahte temel koşu', remaining: [] }, history: [], usage: { output: 1 },
      tasks: [{ id: 'GEL-01', role: 'gelistirici', task: 'Pomodoro sayacını kur', status: 'done' }],
    }))
    await ok('PUT', `/api/media/${mediaId}`, { content: JSON.stringify({ idea: 'Tek sayfalık Pomodoro sayacı', ma: { planKey: key, status: 'planned' } }) })
    let st = await ok('GET', `/api/multiagent/${mediaId}/loop/status`)
    check('durum: temel koşu görünüyor (planKey eşleşti)', st.recall?.status === 'met', `recall=${JSON.stringify(st.recall)?.slice(0, 80)}`)
    check('durum: rounds alanı var, tur yok', Array.isArray(st.rounds) && st.rounds.length === 0 && st.round === null)

    // 2) Kapılar.
    r = await call('POST', `/api/roomenv/${mediaId}/change`, { request: ' ' })
    check('boş istek → 400', r.status === 400)
    r = await call('POST', `/api/roomenv/${mediaId}/change`, { request: 'Skorları saklamak için Express backend ve SQLite veritabanı ekle.' })
    check('yapısal istek → 422 (ekip planı, Aşama 2)', r.status === 422 && r.body?.scale === 'team', JSON.stringify(r.body))

    // 3) Direct tur 1.
    r = await call('POST', `/api/roomenv/${mediaId}/change`, { request: CHANGE_REQUESTS.bugfix })
    check('direct istek → 200', r.status === 200, JSON.stringify(r.body))
    const m = r.body.round.manifest
    check('tur 1: tek rol, oda ajanı, tek görev R1-01', r.body.round.n === 1 && m.team.length === 1 && m.team[0].agentProfile === 'gelistirici' && m.team[0].tasks[0].id === 'R1-01')
    check('tur 1: direct + round + regresyon hedefi', m.direct === true && m.round === 1 && /npm run test/.test(m.goal))
    check('tur 1: recall sıfırlandı', !fs.existsSync(path.join(dir, '.recall', `${mediaId}.json`)))
    const rounds = JSON.parse(fs.readFileSync(path.join(dir, '.focusroom', 'rounds.json'), 'utf8'))
    check('rounds.json: tur 0 (met, özetli) + tur 1 (planned)', rounds.baseKey === key && rounds.rounds.length === 2
      && rounds.rounds[0].n === 0 && rounds.rounds[0].status === 'met' && rounds.rounds[0].tasks?.length === 1
      && rounds.rounds[1].status === 'planned' && rounds.rounds[1].owner === 'gelistirici')
    st = await ok('GET', `/api/multiagent/${mediaId}/loop/status`)
    check('durum: tur 1 planı gösteriliyor', st.round?.n === 1 && st.manifest?.round === 1 && st.recall === null && st.rounds.length === 2)

    // 4) Tur 1 koşmadan yeni tur açılamaz.
    r = await call('POST', `/api/roomenv/${mediaId}/change`, { request: CHANGE_REQUESTS.text })
    check('tur 1 koşmadan tur 2 → 400', r.status === 400)

    if (!RUN) { console.log(`\n[e2e] ${passed} kontrol geçti (model çağrısı yok; gerçek tur için --run)`); return }

    // 5) Gerçek koşu: tur 1.
    console.log('[e2e] tur 1 koşuyor (Sonnet worker + Haiku verify)…')
    const t0 = Date.now()
    const res = await fetch(`${BASE}/api/multiagent/${mediaId}/loop/start`, { method: 'POST' })
    const reader = res.body.getReader()
    for (;;) { const { done } = await reader.read(); if (done) break }
    for (let i = 0; i < 360; i++) {
      st = await ok('GET', `/api/multiagent/${mediaId}/loop/status`)
      if (!st.running && ['met', 'maxed', 'error', 'stopped'].includes(st.recall?.status)) break
      await new Promise(res => setTimeout(res, 5000))
    }
    console.log(`[e2e] tur 1 bitti: status=${st.recall?.status} iter=${st.recall?.iteration} ${Math.round((Date.now() - t0) / 1000)} sn · usage=${JSON.stringify(st.recall?.usage)}`)
    check('tur 1: met', st.recall?.status === 'met', st.recall?.lastError || st.recall?.lastCheck?.reason)
    const q = spawnSync('node', ['scripts/bench.mjs', '--check-only', dir, '--change', 'bugfix'], { cwd: ROOT, encoding: 'utf8' })
    check('tur 1: deterministik kalite (bugfix + npm test)', q.status === 0, q.stdout)
    const r1 = st.rounds.find(x => x.n === 1)
    check('rounds: tur 1 met, başlangıç ≠ bitiş commit, kullanım kayıtlı', r1?.status === 'met' && r1.startCommit && r1.endCommit && r1.startCommit !== r1.endCommit && r1.usage?.output > 0, JSON.stringify(r1))
    // Başlangıçta commit'lenecek değişiklik yoksa startCommit = o anki HEAD (yeni commit açılmaz).
    const log = spawnSync('git', ['log', '--format=%s', '-6'], { cwd: dir, encoding: 'utf8' }).stdout
    const anc = spawnSync('git', ['merge-base', '--is-ancestor', r1.startCommit, r1.endCommit], { cwd: dir })
    check('git: tur sonu commit\'i, başlangıç onun atası', /tur 1 sonu/.test(log) && anc.status === 0, log)
    const diff = spawnSync('git', ['diff', '--name-only', r1.startCommit, r1.endCommit], { cwd: dir, encoding: 'utf8' }).stdout.trim().split('\n')
    console.log(`[e2e] tur 1 değişen dosyalar: ${diff.join(', ')}`)

    // 6) Tur 2 açılır, bağlamında tur 1 var.
    r = await call('POST', `/api/roomenv/${mediaId}/change`, { request: CHANGE_REQUESTS.text })
    check('tur 2 → 200, bağlamda tur 1', r.status === 200 && r.body.round.n === 2 && /Tur 1 \(tamamlandı\)/.test(r.body.round.manifest.roundContext || ''), JSON.stringify(r.body?.round?.manifest?.roundContext))
    console.log(`\n[e2e] ${passed} kontrol geçti`)
  } finally {
    if (mediaId) { try { await ok('DELETE', `/api/media/${mediaId}`) } catch (e) { console.error('[e2e] tile silinemedi:', e.message) } }
    if (prev) { try { await ok('POST', `/api/rooms/${prev.id}/activate`) } catch {} }
  }
}

main().catch((e) => { console.error(`[e2e] HATA: ${e.message}`); process.exit(1) })
