// Oda ekibi reducer'ı (src/agentfloor/crew.js) deterministik kontrolü.
// Gerçek bir MultiAgent koşusunun SSE olay dizisini oynatır ve ekip durumunu denetler.
// Çalıştır: node scripts/verify-crew.mjs
import assert from 'node:assert/strict'
import {
  crewReducer, initialCrew, roleId, describeTool, layoutSeats, pathToSeat, seatOrder,
  LEAD_ID, VERIFIER_ID, REVIEWER_ROLE, prettyRole,
} from '../src/agentfloor/crew.js'
import { demoTimeline, DEMO_MANIFEST } from '../src/agentfloor/demoScript.js'

let passed = 0
const test = (name, fn) => { fn(); passed++; console.log(`  ✓ ${name}`) }
const run = (events, s = initialCrew()) => events.reduce(crewReducer, s)

const manifest = {
  goal: 'index.html açılıyor, sayaç artıyor',
  team: [
    { role: 'frontend', agentProfile: 'web-frontend-expert', model: 'sonnet', tasks: [{ id: 'FRO-01', text: 'index.html yaz' }] },
    { role: 'tester', agentProfile: 'test-generator', model: 'haiku', tasks: [{ id: 'TES-01', text: 'test.js yaz' }] },
  ],
}

console.log('crew reducer')

test('architect_start → lider düşünüyor, yürüyerek giriyor', () => {
  const s = run([{ type: 'architect_start' }])
  assert.equal(s.agents[LEAD_ID].status, 'thinking')
  assert.equal(s.agents[LEAD_ID].instant, false)
  assert.equal(s.activeId, LEAD_ID)
})

test('architect_done → roller katılır, her birine brifing uçağı', () => {
  const s = run([{ type: 'architect_start' }, { type: 'architect_done', manifest }])
  assert.deepEqual(s.order, [LEAD_ID, roleId('frontend'), roleId('tester')])
  assert.equal(s.agents[roleId('frontend')].instant, false)
  assert.equal(s.planes.length, 2)
  assert.equal(s.planes[0].from, LEAD_ID)
  assert.equal(s.agents[LEAD_ID].status, 'done')
  assert.equal(s.board, manifest.goal)
})

test('crew_sync → masalarda anında, biten rol done', () => {
  const recall = { status: 'stopped', tasks: [{ role: 'frontend', status: 'done' }, { role: 'tester', status: 'pending' }] }
  const s = run([{ type: 'crew_sync', manifest, recall, running: false }])
  assert.equal(s.agents[roleId('frontend')].instant, true)
  assert.equal(s.agents[roleId('frontend')].status, 'done')
  assert.equal(s.agents[roleId('tester')].status, 'idle')
  assert.equal(s.planes.length, 0)
})

test('crew_sync iki kez çağrılınca ajan çoğalmaz', () => {
  const s = run([{ type: 'crew_sync', manifest }, { type: 'crew_sync', manifest }])
  assert.equal(s.order.length, 3)
})

test('tam koşu: görev → tool → bitti → denetim → tamam', () => {
  const s0 = run([{ type: 'crew_sync', manifest }, { type: 'loop_started' }, { type: 'ma_orchestrating' }])
  assert.equal(s0.agents[LEAD_ID].status, 'thinking')

  const s1 = run([{ type: 'ma_task', role: 'frontend', task: 'index.html yaz', taskId: 'FRO-01' }], s0)
  assert.equal(s1.activeId, roleId('frontend'))
  assert.equal(s1.agents[roleId('frontend')].status, 'thinking')
  assert.equal(s1.planes.at(-1).to, roleId('frontend'))

  const s2 = run([{ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: '/x/room/index.html' } }] } }], s1)
  assert.equal(s2.agents[roleId('frontend')].status, 'working')
  assert.equal(s2.agents[roleId('frontend')].activity, 'Yazıyor: index.html')
  assert.equal(s2.agents[roleId('frontend')].tool, 'Write')
  assert.equal(s2.agents[roleId('tester')].status, 'idle', 'yalnız aktif rol çalışır')

  const s3 = run([{ type: 'assistant', message: { content: [{ type: 'text', text: 'Sayfayı kurdum, şimdi stil.' }] } }], s2)
  assert.equal(s3.agents[roleId('frontend')].status, 'thinking')

  const s4 = run([{ type: 'ma_task_done', role: 'frontend', task: 'index.html yaz', summary: 'index.html hazır' }], s3)
  assert.equal(s4.agents[roleId('frontend')].status, 'done')
  assert.equal(s4.activeId, null)
  assert.equal(s4.planes.at(-1).from, roleId('frontend'))
  assert.equal(s4.planes.at(-1).to, LEAD_ID)

  const s5 = run([{ type: 'loop_verifying' }], s4)
  assert.equal(s5.agents[VERIFIER_ID].kind, 'verifier')
  assert.equal(s5.phase, 'verifying')

  const s6 = run([{ type: 'loop_iteration', recall: { lastCheck: { met: true, reason: 'hedef karşılandı' } } }], s5)
  assert.equal(s6.agents[VERIFIER_ID].leaving, true)
  assert.equal(s6.planes.at(-1).from, VERIFIER_ID)

  const s7 = run([{ type: 'loop_done', recall: { status: 'met' } }], s6)
  for (const id of [LEAD_ID, roleId('frontend'), roleId('tester')]) assert.equal(s7.agents[id].status, 'done')
  assert.equal(s7.agents[VERIFIER_ID].leaving, true, 'ayrılan denetçi kutlamaya katılmaz')
})

test('tool olayı aktif rol yokken yok sayılır (aynı referans)', () => {
  const s0 = run([{ type: 'crew_sync', manifest }])
  const s1 = crewReducer(s0, { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: {} }] } })
  assert.equal(s1, s0)
})

test('code-reviewer misafir olarak gelir, bitince çıkar; tekrar gelirse yeni ziyaret', () => {
  let s = run([{ type: 'crew_sync', manifest }, { type: 'ma_task', role: REVIEWER_ROLE, task: 'review' }])
  const id = roleId(REVIEWER_ROLE)
  assert.equal(s.agents[id].kind, 'guest')
  assert.equal(s.agents[id].visit, 1)
  assert.ok(seatOrder(s).includes(id))
  s = run([{ type: 'ma_task_done', role: REVIEWER_ROLE, summary: 'ok' }], s)
  assert.equal(s.agents[id].leaving, true)
  assert.ok(!seatOrder(s).includes(id), 'ayrılan misafirin masası kalkar')
  s = run([{ type: 'ma_task', role: REVIEWER_ROLE, task: 'tekrar' }], s)
  assert.equal(s.agents[id].leaving, false)
  assert.equal(s.agents[id].visit, 2)
})

test('hata aktif role yazılır; yoksa lidere', () => {
  let s = run([{ type: 'crew_sync', manifest }, { type: 'ma_task', role: 'tester', task: 't' }, { type: 'error', message: 'limit' }])
  assert.equal(s.agents[roleId('tester')].status, 'error')
  s = run([{ type: 'crew_sync', manifest }, { type: 'error', message: 'çöktü' }])
  assert.equal(s.agents[LEAD_ID].status, 'error')
})

test('maxed → lider "senin kararın" bekliyor', () => {
  const s = run([{ type: 'crew_sync', manifest }, { type: 'loop_done', recall: { status: 'maxed' } }])
  assert.equal(s.agents[LEAD_ID].status, 'waiting')
})

test('uçak kuyruğu sınırlı', () => {
  let s = run([{ type: 'crew_sync', manifest }])
  for (let i = 0; i < 20; i++) s = crewReducer(s, { type: 'ma_task', role: 'frontend', task: `t${i}` })
  assert.equal(s.planes.length, 8)
  assert.ok(s.planes.every((p, i, a) => i === 0 || p.id > a[i - 1].id), 'id artan')
})

test('describeTool / prettyRole', () => {
  assert.equal(describeTool('Edit', { file_path: 'a/b/style.css' }), 'Düzenliyor: style.css')
  assert.equal(describeTool('Bash', { command: 'npm test' }), '$ npm test')
  assert.equal(describeTool('Unknown'), 'Unknown')
  assert.equal(prettyRole('web-frontend'), 'Web Frontend')
  assert.equal(prettyRole('istemci_ui'), 'İstemci Ui')
})

test('yerleşim: masalar çakışmaz, lider ve denetçi tile dışında', () => {
  const ids = ['a', 'b', 'c', 'd', 'e']
  const { seats, backZ, rows } = layoutSeats(ids, 3)
  assert.equal(rows, 2)
  const pts = ids.map(id => seats[id])
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    assert.ok(Math.hypot(pts[i].x - pts[j].x, pts[i].z - pts[j].z) >= 1.7, `${ids[i]}-${ids[j]} çok yakın`)
  }
  assert.ok(seats[LEAD_ID].x < -3 && seats[VERIFIER_ID].x > 3, 'tile önünü kapatmazlar')
  assert.ok(backZ >= Math.max(...pts.map(p => p.z)))
  const path = pathToSeat([10, 12], seats.a, 'a', backZ)
  assert.deepEqual(path.at(-1), [seats.a.x, seats.a.z])
  assert.deepEqual(path[0], [10, 12])
})

test('yeniden planlama: manifestten çıkan rol ayrılır', () => {
  const next = { goal: 'g', team: [{ role: 'frontend', tasks: ['x'] }, { role: 'backend', tasks: ['y'] }] }
  const s = run([{ type: 'crew_sync', manifest }, { type: 'architect_done', manifest: next }])
  assert.equal(s.agents[roleId('tester')].leaving, true)
  assert.equal(s.agents[roleId('frontend')].leaving, false)
  assert.equal(s.agents[roleId('backend')].kind, 'worker')
  assert.ok(!seatOrder(s).includes(roleId('tester')), 'ayrılanın masası kalkar')
})

test('demo zaman çizelgesi: sıralı, sonunda herkes bitti', () => {
  const tl = demoTimeline(DEMO_MANIFEST)
  assert.ok(tl.every((x, i) => i === 0 || x.at >= tl[i - 1].at), 'zaman artan')
  const s = tl.reduce((st, x) => crewReducer(st, x.ev), initialCrew())
  for (const m of DEMO_MANIFEST.team) assert.equal(s.agents[roleId(m.role)].status, 'done')
  assert.equal(s.agents[LEAD_ID].status, 'done')
  assert.equal(s.agents[roleId(REVIEWER_ROLE)].leaving, true)
  assert.equal(s.agents[VERIFIER_ID].leaving, true)
  assert.ok(s.planes.length > 0)
  assert.ok(tl.at(-1).at < 120_000, 'demo 2 dakikayı geçmez')
})

// ── Paralel dalga (worktree izolasyonu) ──────────────────────────────────────
const tool = (name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } })

test('paralel: maRole etiketli olay doğru masaya gider', () => {
  let s = run([
    { type: 'architect_done', manifest },
    { type: 'ma_task', role: 'frontend', task: 'index.html yaz', taskId: 'FRO-01', parallel: true },
    { type: 'ma_task', role: 'tester', task: 'test.js yaz', taskId: 'TES-01', parallel: true },
  ])
  assert.equal(s.activeId, roleId('tester'), 'son başlayan aktif')
  s = crewReducer(s, { ...tool('Write', { file_path: '/x/index.html' }), maRole: 'frontend' })
  assert.equal(s.agents[roleId('frontend')].activity, 'Yazıyor: index.html', 'etiket aktif rolü ezer')
  assert.equal(s.agents[roleId('tester')].status, 'thinking')
  s = crewReducer(s, { type: 'ma_task_done', role: 'tester', summary: 'tamam' })
  s = crewReducer(s, { ...tool('Edit', { file_path: '/x/app.js' }), maRole: 'frontend' })
  assert.equal(s.agents[roleId('frontend')].activity, 'Düzenliyor: app.js', 'diğeri bitince de akış sürer')
})

test('paralel: çakışma → rol bekliyor, gerekçe görünür', () => {
  const s = run([
    { type: 'architect_done', manifest },
    { type: 'ma_task', role: 'frontend', task: 'index.html yaz', parallel: true },
    { type: 'ma_task_conflict', role: 'frontend', taskId: 'FRO-01', files: ['style.css'] },
  ])
  assert.equal(s.agents[roleId('frontend')].status, 'waiting')
  assert.match(s.agents[roleId('frontend')].activity, /style\.css/)
  assert.equal(s.activeId, null)
})

test('crew_sync: recall.activeRoles → iki rol birden çalışıyor', () => {
  const rec = {
    status: 'running', activeRoles: ['frontend', 'tester'],
    tasks: [{ id: 'FRO-01', role: 'frontend', task: 'index.html yaz', status: 'pending' }, { id: 'TES-01', role: 'tester', task: 'test.js yaz', status: 'pending' }],
  }
  const s = run([{ type: 'crew_sync', manifest, recall: rec, running: true }])
  assert.equal(s.agents[roleId('frontend')].status, 'working')
  assert.equal(s.agents[roleId('tester')].status, 'working')
  assert.equal(s.agents[roleId('tester')].activity, 'test.js yaz')
})

console.log(`\n${passed} kontrol geçti`)
