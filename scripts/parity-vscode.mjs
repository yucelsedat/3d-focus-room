#!/usr/bin/env node
// Aşama 10 — VS Code paritesi: "VS Code eşdeğeri" kol.
//
// Soru: Oda Projesi tile'ında proje geliştirmek, aynı işi VS Code eklentisinde yapmaktan
// pahalı mı? VS Code eklentisi de aynı `claude` CLI'ını kalıcı stream-json süreciyle
// çalıştırır. Bu betik onu kullanıcının GERÇEK ayarlarıyla taklit eder:
//   - ayar kaynakları varsayılan (user+project+local): skill'ler, eklentiler, MCP
//     sunucuları, ~/.claude/CLAUDE.md, kullanıcının model/efor ayarı (ör. opus + high)
//   - Focus Room'a özgü hiçbir bayrak yok (--effort, --disable-slash-commands,
//     --exclude-dynamic-system-prompt-sections, --append-system-prompt, TTL env'i yok)
//   - tek fark güvenlik: izinsiz çalışsın diye --dangerously-skip-permissions ve
//     ajan dev sunucusunu öldürmesin diye bash-guard hook'u (hook token harcamaz)
// Eklentinin kendi eklediği IDE bölümü/IDE MCP aracı taklit edilmez (küçük; rapora not).
//
// Kullanım:
//   node scripts/parity-vscode.mjs --scenario roomsession-api-plus-chat --label vsc-r1
//   (senaryonun sohbet mesajları bench-scenarios.mjs'ten — tile kolu ile harfi harfine aynı)
//
// Çıktı: data/bench/<label>-vscode-<senaryo>-<ts>.json — bench.mjs ile aynı totals alanları.

import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { SCENARIOS, chatPromptsOf } from './bench-scenarios.mjs'
import { turnRecord, accumulate } from '../server/quotaLedger.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

function arg(name, def = null) {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : def
}
const scenarioName = arg('scenario')
const label = arg('label')
const MODEL = arg('model', null)          // boş = kullanıcının settings.json'daki modeli
const GUARD_PORT = arg('guard-port', '5001')
const prompts = chatPromptsOf(scenarioName)
if (!prompts || !label) {
  console.error('Kullanım: node scripts/parity-vscode.mjs --scenario <roomsession-api-plus-chat|roomsession-chat3> --label <etiket>')
  process.exit(1)
}

// Taze terminal/VS Code gibi: bu betiği çağıran Claude oturumundan sızan CLAUDE* env'leri sil.
function cleanEnv() {
  const env = { ...process.env }
  for (const k of Object.keys(env)) if (/^CLAUDE/.test(k) || k === 'AI_AGENT') delete env[k]
  env.FOCUS_ROOM_PORT = GUARD_PORT
  return env
}

const guardSettings = JSON.stringify({
  hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `node "${path.join(ROOT, 'bash-guard-hook.js')}"` }] }] },
})

const userMsg = (text) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n'

function toolResultCharsOf(ev) {
  if (ev?.type !== 'user' || ev.parent_tool_use_id || ev.isSidechain) return 0
  const c = ev.message?.content
  if (!Array.isArray(c)) return 0
  let n = 0
  for (const b of c) {
    if (b?.type !== 'tool_result') continue
    n += typeof b.content === 'string' ? b.content.length : JSON.stringify(b.content ?? '').length
  }
  return n
}

async function main() {
  const dir = path.join(ROOT, 'room-projects', '__parity-vscode__')
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })

  const args = ['--print', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    ...(MODEL ? ['--model', MODEL] : []),
    '--dangerously-skip-permissions', '--settings', guardSettings]
  console.log(`[parity] senaryo=${scenarioName} label=${label} model=${MODEL || '(kullanıcı ayarı)'} tur=${prompts.length}`)
  const child = spawn('claude', args, { cwd: dir, env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (d) => { stderr += d })

  const totals = {}
  const turnsOut = []
  let prevModelUsage = null, firstUsage = null, toolChars = 0, tools = 0
  let initInfo = null
  let waiter = null
  let buf = ''
  child.stdout.on('data', (d) => {
    buf += d
    let nl
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl); buf = buf.slice(nl + 1)
      if (!line.trim()) continue
      let ev; try { ev = JSON.parse(line) } catch { continue }
      if (ev.type === 'system' && ev.subtype === 'init' && !initInfo) {
        initInfo = { model: ev.model, tools: (ev.tools || []).length, mcpServers: (ev.mcp_servers || []).map(s => `${s.name}:${s.status}`), skills: (ev.skills || ev.slash_commands || []).length }
      }
      if (ev.type === 'assistant' && !ev.parent_tool_use_id && !ev.isSidechain) {
        if (!firstUsage && ev.message?.usage) firstUsage = ev.message.usage
        for (const b of ev.message?.content || []) if (b?.type === 'tool_use') tools++
      }
      toolChars += toolResultCharsOf(ev)
      if (ev.type === 'result') {
        const rec = turnRecord(ev, { prevModelUsage, firstUsage, toolResultChars: toolChars })
        accumulate(totals, rec)
        prevModelUsage = ev.modelUsage || prevModelUsage
        const u = rec?.usage || {}
        const line2 = `   vscode turn=${turnsOut.length + 1} in=${u.input} cw=${u.cacheWrite} cr=${u.cacheRead} out=${u.output} q=${rec?.points.toFixed(4)} cold=${rec?.cold ? 1 : 0} tools=${tools} toolchars=${toolChars} model=${rec?.family}`
        console.log(line2)
        turnsOut.push({ usage: u, points: rec?.points, cold: rec?.cold, numTurns: ev.num_turns, tools, toolResultChars: toolChars, isError: !!ev.is_error, resultText: ev.is_error ? String(ev.result || ev.subtype || '').slice(0, 300) : undefined, modelUsage: ev.modelUsage })
        firstUsage = null; toolChars = 0; tools = 0
        if (waiter) { const w = waiter; waiter = null; w() }
      }
    }
  })

  const startedAt = new Date()
  let error = null
  try {
    for (const p of prompts) {
      const done = new Promise((resolve, reject) => {
        waiter = resolve
        const t = setTimeout(() => reject(new Error('tur 30 dk içinde bitmedi')), 30 * 60 * 1000)
        child.once('exit', (code) => { clearTimeout(t); reject(new Error(`claude erken çıktı (kod ${code}): ${stderr.slice(-300)}`)) })
        const orig = waiter; waiter = () => { clearTimeout(t); orig() }
      })
      child.stdin.write(userMsg(p))
      await done
    }
  } catch (e) { error = e.message }
  child.stdin.end()
  await new Promise((r) => { if (child.exitCode !== null) r(); else { child.once('exit', r); setTimeout(() => { try { child.kill() } catch {} ; r() }, 15000) } })
  const finishedAt = new Date()

  // Kalite: tile kolu ile aynı deterministik kontrol (bench.mjs --check-only).
  let functional = null
  if (!error) {
    const flag = scenarioName === 'roomsession-chat3' ? '--chat3' : '--plus'
    const r = spawnSync('node', [path.join(ROOT, 'scripts', 'bench.mjs'), '--check-only', dir, flag], { encoding: 'utf8', timeout: 5 * 60 * 1000 })
    try { functional = JSON.parse((r.stdout || '').trim().split('\n').pop()) } catch { functional = { ok: false, reason: 'kontrol çıktısı okunamadı' } }
    console.log(`[parity] kalite: ${functional.ok ? 'GEÇTİ' : 'KALDI'} ${JSON.stringify(functional.checks || {})}`)
  }

  const out = {
    scenario: scenarioName, arm: 'vscode-eq', label,
    note: 'VS Code eşdeğeri: kullanıcının tam ayarları, Focus Room bayrakları yok (scripts/parity-vscode.mjs)',
    startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString(),
    durationSec: Math.round((finishedAt - startedAt) / 1000),
    error, model: MODEL, init: initInfo, functional,
    // API hatasıyla biten tur (aşırı yük, limit) → koşu geçersiz; karşılaştırmaya girmez.
    invalid: turnsOut.some(t => t.isError),
    totals, turns: turnsOut,
  }
  const benchDir = path.join(ROOT, 'data', 'bench')
  fs.mkdirSync(benchDir, { recursive: true })
  const ts = startedAt.toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const file = path.join(benchDir, `${label}-vscode-${scenarioName}-${ts}.json`)
  fs.writeFileSync(file, JSON.stringify(out, null, 2))
  console.log(`[parity] sonuç yazıldı: ${path.relative(ROOT, file)}`)
  console.log(`[parity] kota: ${(totals.quotaPoints || 0).toFixed(4)}% haftalık (tahmin) · soğuk tur ${totals.coldTurns || 0}/${totals.calls || 0} · araç-tur ${totals.turns || 0}`)
  console.log(`[parity] init: ${JSON.stringify(initInfo)}`)
  if (out.invalid) console.error(`[parity] GEÇERSİZ: API hatalı tur — ${turnsOut.filter(t => t.isError).map(t => t.resultText).join(' | ')}`)
  if (error) { console.error(`[parity] HATA: ${error}`); process.exit(2) }
}

main().catch((e) => { console.error('[parity] hata:', e.message); process.exit(1) })
