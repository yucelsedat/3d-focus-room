// Sahipsiz oturum koruması (server/sessions/orphans.js). Model çağrısı YOK; yalnız Linux.
// Sahte bir "claude" betiği iki kez başlatılır: biri sahipsiz (ebeveyni ölmüş → systemd/init'e
// bağlanır), biri bu testin çocuğu (ebeveyni yaşıyor). Yalnız sahipsiz olan kapatılmalı.
// Çalıştır: node scripts/verify-orphans.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { killOrphanSessionsIn } from '../server/sessions/orphans.js'

if (process.platform !== 'linux') { console.log('Linux değil — atlandı'); process.exit(0) }
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orphans-verify-')))
const room = path.join(tmp, 'oda'), other = path.join(tmp, 'baska')
fs.mkdirSync(room); fs.mkdirSync(other)
// Gerçek claude yerel bir ikili: argv[0] '…/claude'. Sahtesi: argv[0]'ı 'claude' yapılmış,
// ek argümanları yok sayan bir python uykusu.
const SLEEP = "import time; time.sleep(60)"
const orphan = (dir) => Number(execFileSync('sh', ['-c',
  `cd "${dir}" && setsid bash -c 'exec -a claude python3 -c "${SLEEP}" --print --input-format stream-json' >/dev/null 2>&1 & echo $!`]).toString().trim())
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const wait = (ms) => new Promise(r => setTimeout(r, ms))

const orphanPid = orphan(room)
const child = spawn('python3', ['-c', SLEEP, '--print', '--input-format', 'stream-json'], { cwd: room, stdio: 'ignore', argv0: 'claude' })
const elsewhere = orphan(other)
await wait(500)

let passed = 0
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`) }
console.log('sahipsiz oturum koruması')
await test('sahipsiz süreç cmdline\'ı claude + stream-json ve cwd oda olarak görünür', async () => {
  const cmd = fs.readFileSync(`/proc/${orphanPid}/cmdline`, 'utf8')
  assert.ok(/claude/.test(cmd) && cmd.includes('stream-json'), cmd)
  assert.equal(fs.readlinkSync(`/proc/${orphanPid}/cwd`), room)
})
await test('yalnız aynı klasördeki SAHİPSİZ süreç kapatılır; ebeveyni yaşayan ve başka klasördeki kalır', async () => {
  const killed = killOrphanSessionsIn(room)
  await wait(500)
  assert.deepEqual(killed, [orphanPid])
  assert.equal(alive(orphanPid), false)
  assert.equal(alive(child.pid), true, 'ebeveyni (bu test) yaşıyor')
  assert.equal(alive(elsewhere), true, 'başka oda')
})
await test('olmayan klasör ve tekrar çağrı güvenli', async () => {
  assert.deepEqual(killOrphanSessionsIn(path.join(tmp, 'yok')), [])
  assert.deepEqual(killOrphanSessionsIn(room), [])
})

child.kill('SIGTERM')
try { process.kill(elsewhere, 'SIGTERM') } catch {}
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} kontrol geçti`)
