// Agent Setups değişiklik turları — server/maRounds.js kontrolü. Model çağrısı YOK.
// Çalıştır: node scripts/verify-rounds.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as R from '../server/maRounds.js'
import { CHANGE_REQUESTS } from './bench-scenarios.mjs'

let passed = 0
const test = (name, fn) => { fn(); passed++; console.log(`  ✓ ${name}`) }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rounds-verify-'))

test('boyut kapısı: bench değişiklik istekleri direct', () => {
  for (const [k, req] of Object.entries(CHANGE_REQUESTS)) {
    assert.equal(R.classifyChangeScale(req).scale, 'direct', `${k}: ${R.classifyChangeScale(req).reason}`)
  }
})

test('boyut kapısı: proje türü kelimesi (oyun, react) tek başına ekip işi değil', () => {
  assert.equal(R.classifyChangeScale('Oyuna skor tablosu ekle, en yüksek skor localStorage\'da dursun.').scale, 'direct')
  assert.equal(R.classifyChangeScale('React bileşenindeki butonun rengini maviye çevir.').scale, 'direct')
})

test('boyut kapısı: yapısal değişiklik / uzun / çok parçalı istek team', () => {
  assert.equal(R.classifyChangeScale('Projeyi baştan TypeScript ile yaz.').scale, 'team')
  assert.equal(R.classifyChangeScale('Kullanıcı girişi (login) ve üyelik ekle.').scale, 'team')
  assert.equal(R.classifyChangeScale('Express backend ile skorları sakla.').scale, 'team')
  assert.equal(R.classifyChangeScale('x'.repeat(700)).scale, 'team')
  assert.equal(R.classifyChangeScale('- başlığı değiştir\n- rengi değiştir\n- buton ekle\n- footer ekle\n- favicon ekle').scale, 'team')
})

test('mentionedFiles: istekteki dosya adları', () => {
  assert.deepEqual(R.mentionedFiles("style.css'teki rengi ve ./src/app.js içindeki sayacı düzelt"), ['style.css', 'src/app.js'])
  assert.deepEqual(R.mentionedFiles('rengi değiştir'), [])
})

test('pickOwner: dosya sahibi > en çok görevli > ilk ajan', () => {
  const agents = [{ name: 'backend', model: 'sonnet' }, { name: 'frontend', model: 'haiku' }]
  const plan = { tasks: [
    { agent: 'backend', owns: ['server.js'] }, { agent: 'backend', owns: ['db.js'] },
    { agent: 'frontend', owns: ['public/style.css'] },
  ] }
  assert.equal(R.pickOwner({ request: 'style.css rengini değiştir', plan, agents }).name, 'frontend')
  assert.equal(R.pickOwner({ request: 'rengi değiştir', plan, agents }).name, 'backend')
  assert.equal(R.pickOwner({ request: 'x', plan: null, agents }).name, 'backend')
  assert.equal(R.pickOwner({ request: 'x', plan, agents: [] }), null)
})

test('projectChecks + roundGoal: package.json script\'leri regresyon kriteri', () => {
  const d = path.join(tmp, 'p1')
  fs.mkdirSync(d)
  fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { test: 'node --test', build: 'vite build', dev: 'vite' } }))
  assert.deepEqual(R.projectChecks(d), ['npm run build', 'npm run test'])
  assert.match(R.roundGoal('rengi değiştir', R.projectChecks(d)), /npm run build, npm run test.*0 ile/)
  fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }))
  assert.deepEqual(R.projectChecks(d), [])
  assert.match(R.roundGoal('x', []), /bozulmadı/)
})

test('directRoundSpec: tek rol, tek görev, istek ve dosyalar', () => {
  const s = R.directRoundSpec({ n: 2, request: 'app.js sayacını düzelt', owner: { name: 'frontend', model: 'haiku' }, checks: ['npm run test'], brief: 'Pomodoro' })
  assert.equal(s.team.length, 1)
  assert.equal(s.team[0].model, 'haiku')
  assert.equal(s.team[0].tasks[0].id, 'R2-01')
  assert.deepEqual(s.team[0].tasks[0].owns, ['app.js'])
  assert.match(s.team[0].tasks[0].text, /Tur 2.*app\.js sayacını düzelt/s)
  assert.match(s.goal, /npm run test/)
})

test('tur kaydı: yaz/oku, upsert, sıra numarası', () => {
  const d = path.join(tmp, 'p2')
  let st = R.readRounds(d)
  assert.equal(st.rounds.length, 0)
  assert.equal(R.nextRoundNo(st), 1)
  st = R.ensureBase(st, 'k1').store
  st = R.upsertRound(st, 0, { request: null, status: 'met' })
  st = R.upsertRound(st, 1, { request: 'a', status: 'planned' })
  st = R.upsertRound(st, 1, { status: 'met', endCommit: 'abc' })
  R.writeRounds(d, st)
  const back = R.readRounds(d)
  assert.equal(back.baseKey, 'k1')
  assert.deepEqual(back.rounds.map(r => [r.n, r.status]), [[0, 'met'], [1, 'met']])
  assert.equal(back.rounds[1].request, 'a')
  assert.equal(back.rounds[1].endCommit, 'abc')
  assert.equal(R.nextRoundNo(back), 2)
})

test('ensureBase: plan değişince turlar arşive, sayaç sıfır', () => {
  let st = R.upsertRound(R.ensureBase(R.readRounds(path.join(tmp, 'yok')), 'k1').store, 1, { request: 'a' })
  const { store, archived } = R.ensureBase(st, 'k2')
  assert.equal(archived, 1)
  assert.equal(store.rounds.length, 0)
  assert.equal(store.archived[0].baseKey, 'k1')
  assert.equal(R.ensureBase(store, 'k2').archived, 0)
})

test('roundContext: son 3 değişiklik turu, tur 0 hariç', () => {
  let st = R.ensureBase(R.readRounds(path.join(tmp, 'yok2')), 'k').store
  st = R.upsertRound(st, 0, { status: 'met' })
  for (let i = 1; i <= 4; i++) st = R.upsertRound(st, i, { request: `istek ${i}`, status: i === 4 ? 'planned' : 'met' })
  const c = R.roundContext(st)
  assert.doesNotMatch(c, /istek 1/)
  assert.match(c, /Tur 2 \(tamamlandı\): istek 2/)
  assert.match(c, /Tur 4 \(planlandı\): istek 4/)
})

test('summarizeRecall: kalıcı özet', () => {
  const s = R.summarizeRecall({ status: 'met', iteration: 2, lastCheck: { met: true, reason: 'ok' }, usage: { output: 10, quotaPoints: 0.01 }, tasks: [{ id: 'A', role: 'r', task: 't', status: 'done' }] })
  assert.equal(s.status, 'met')
  assert.equal(s.verdict.met, true)
  assert.equal(s.usage.output, 10)
  assert.deepEqual(s.tasks, [{ id: 'A', role: 'r', task: 't', status: 'done' }])
  assert.deepEqual(R.summarizeRecall(null), {})
})

test('validateRequest', () => {
  assert.equal(R.validateRequest('  ').ok, false)
  assert.equal(R.validateRequest('x'.repeat(5000)).ok, false)
  assert.equal(R.validateRequest(' rengi değiştir ').request, 'rengi değiştir')
})

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\nverify-rounds: ${passed} kontrol geçti`)
