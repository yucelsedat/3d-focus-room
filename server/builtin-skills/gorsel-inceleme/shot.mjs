#!/usr/bin/env node
// Focus Room — görsel inceleme aracı (paket kurmadan): siteyi gerçek Chrome'da açar,
// sayfayı adım adım kaydırarak ekran görüntüsü alır, 4'lü paftalar (sheet) üretir ve
// konsol hatalarını, kırık istekleri, WebGL sürücüsünü ve kare hızını raporlar.
//
// Chrome DevTools Protocol'ü Node'un yerleşik WebSocket'iyle konuşur (Node ≥ 22).
//
// Kullanım (proje kökünden):
//   node .claude/skills/gorsel-inceleme/shot.mjs                 # dist/ varsa onu, yoksa . sunar
//   node .claude/skills/gorsel-inceleme/shot.mjs --mobile        # + 390×844 mobil geçiş
//   node .claude/skills/gorsel-inceleme/shot.mjs --sections ".hero,.gallery,footer"
//   node .claude/skills/gorsel-inceleme/shot.mjs --url http://127.0.0.1:5173/   # çalışan sunucu
//   seçenekler: --dir <klasör> --out <klasör> --steps <n=6> --wait <ms=6000> --label <ad>
//
// Çıktı: <out>/sheet-*.jpg (önce bunları oku), <out>/desktop-*.jpg, mobile-*.jpg, report.json

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'

const argv = process.argv.slice(2)
const opt = (n, d = null) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d }
const flag = (n) => argv.includes(`--${n}`)
const STEPS = Math.max(1, Math.min(16, parseInt(opt('steps', '6'), 10) || 6))
const WAIT = Math.max(500, parseInt(opt('wait', '6000'), 10) || 6000)
const SECTIONS = (opt('sections', '') || '').split(',').map(s => s.trim()).filter(Boolean)
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
const OUT = path.resolve(opt('out', path.join('.focusroom', 'shots', `${stamp}${opt('label') ? '-' + opt('label') : ''}`)))
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const rel = (f) => { const r = path.relative(process.cwd(), f); return r.startsWith('..') ? f : r }

if (typeof WebSocket !== 'function') { console.error('Node 22+ gerekli (yerleşik WebSocket yok).'); process.exit(2) }

// ── Statik sunucu ────────────────────────────────────────────────────────────
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.avif': 'image/avif', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.txt': 'text/plain',
}
function serve(root) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
      let f = path.join(root, p)
      if (!f.startsWith(root)) { res.writeHead(403).end(); return }
      try { if (fs.statSync(f).isDirectory()) f = path.join(f, 'index.html') } catch {}
      if (!fs.existsSync(f) && !path.extname(p)) f = path.join(root, 'index.html')   // SPA
      fs.readFile(f, (err, buf) => {
        if (err) { res.writeHead(404).end('not found'); return }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' })
        res.end(buf)
      })
    })
    srv.listen(0, '127.0.0.1', () => resolve({ srv, url: `http://127.0.0.1:${srv.address().port}/` }))
  })
}

// ── Chrome ───────────────────────────────────────────────────────────────────
function findChrome() {
  const c = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  const pw = path.join(os.homedir(), '.cache', 'ms-playwright')
  try {
    for (const d of fs.readdirSync(pw).filter(x => /^chromium-\d+$/.test(x)).sort().reverse()) {
      c.push(path.join(pw, d, 'chrome-linux64', 'chrome'), path.join(pw, d, 'chrome-linux', 'chrome'))
    }
  } catch {}
  return c.find(p => p && fs.existsSync(p)) || null
}
const GPU_ARGS = ['--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl']
const SOFT_ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']

async function launch(exe, extra) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fr-shot-'))
  const proc = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', ...extra, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = ''
    const t = setTimeout(() => reject(new Error('Chrome açılmadı (20 sn)')), 20000)
    proc.stderr.on('data', d => { buf += d; const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf); if (m) { clearTimeout(t); resolve(m[1]) } })
    proc.on('exit', c => { clearTimeout(t); reject(new Error(`Chrome kapandı (kod ${c}): ${buf.slice(-300)}`)) })
  })
  const port = new URL(wsUrl).port
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  const page = list.find(x => x.type === 'page')
  const cdp = await connect(page.webSocketDebuggerUrl)
  const close = () => { try { cdp.ws.close() } catch {} try { proc.kill('SIGKILL') } catch {} try { fs.rmSync(profile, { recursive: true, force: true }) } catch {} }
  return { cdp, close }
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    let id = 0
    const pending = new Map()
    const handlers = new Map()
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data)
      if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result) }
      else if (m.method) for (const h of handlers.get(m.method) || []) h(m.params)
    }
    ws.onerror = () => reject(new Error('CDP bağlantısı kurulamadı'))
    ws.onopen = () => resolve({
      ws,
      send: (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id: i, method, params })) }),
      on: (ev, fn) => handlers.set(ev, [...(handlers.get(ev) || []), fn]),
      once: (ev) => new Promise(r => { const fn = (p) => { handlers.set(ev, (handlers.get(ev) || []).filter(x => x !== fn)); r(p) }; handlers.set(ev, [...(handlers.get(ev) || []), fn]) }),
    })
  })
}

const evaluate = async (cdp, expr) => (await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.value

const WEBGL_INFO = `(() => { const c = document.createElement('canvas'); const gl = c.getContext('webgl2') || c.getContext('webgl');
  if (!gl) return 'yok'; const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'webgl (sürücü adı gizli)' })()`
const FPS = `new Promise(r => { let n = 0, slow = 0, last = performance.now(); const t0 = last;
  const f = (t) => { n++; if (t - last > 50) slow++; last = t; if (t - t0 < 2000) requestAnimationFrame(f); else r({ fps: Math.round(n / ((t - t0) / 1000)), slowFrames: slow }) };
  requestAnimationFrame(f) })`
// Kaydırmayı yumuşak yap: scroll'a bağlı (scrub) animasyonlar ara durumları görebilsin.
const SCROLL_TO = (y) => `new Promise(r => { const from = scrollY, to = ${y}, n = 12; let i = 0;
  const step = () => { i++; window.scrollTo(0, from + (to - from) * i / n); window.dispatchEvent(new Event('scroll')); if (i < n) setTimeout(step, 60); else r(scrollY) }; step() })`

async function pass(cdp, url, { name, width, height, mobile, log }) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile })
  if (mobile) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  const loaded = cdp.once('Page.loadEventFired')
  await cdp.send('Page.navigate', { url })
  await Promise.race([loaded, sleep(30000)])
  await sleep(WAIT)
  const fpsTop = await evaluate(cdp, FPS)
  let targets
  if (SECTIONS.length) {
    targets = []
    for (const sel of SECTIONS) {
      const y = await evaluate(cdp, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; return Math.round(el.getBoundingClientRect().top + scrollY) })()`)
      if (y == null) log.push(`seçici bulunamadı: ${sel}`); else targets.push({ y, label: sel })
    }
  } else {
    const max = await evaluate(cdp, 'Math.max(0, document.documentElement.scrollHeight - innerHeight)')
    const n = max > 0 ? STEPS : 1
    targets = Array.from({ length: n }, (_, i) => ({ y: n === 1 ? 0 : Math.round(max * i / (n - 1)), label: `%${n === 1 ? 0 : Math.round(100 * i / (n - 1))}` }))
  }
  const shots = []
  for (const [i, t] of targets.entries()) {
    await evaluate(cdp, SCROLL_TO(t.y))
    await sleep(1600)
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 })
    const file = path.join(OUT, `${name}-${String(i + 1).padStart(2, '0')}.jpg`)
    fs.writeFileSync(file, Buffer.from(data, 'base64'))
    shots.push({ file, label: t.label, data })
  }
  const fpsEnd = await evaluate(cdp, FPS)
  const meta = await evaluate(cdp, `({ title: document.title, docHeight: document.documentElement.scrollHeight,
    overflowX: document.documentElement.scrollWidth > innerWidth + 1, imgsBroken: [...document.images].filter(i => i.complete && i.naturalWidth === 0).map(i => i.getAttribute('src')).slice(0, 10),
    canvases: [...document.querySelectorAll('canvas')].map(c => c.width + 'x' + c.height) })`)
  return { shots, fpsTop, fpsEnd, meta }
}

// 4'lü pafta: görüntüler sayfa içinde ızgaraya dizilir, tek ekran görüntüsü alınır.
async function sheets(cdp, shots, { name, width, height, mobile }) {
  const cols = mobile ? 4 : 2, rows = mobile ? 1 : 2, per = cols * rows
  const tw = mobile ? 300 : 720, th = Math.round(tw * height / width)
  const out = []
  for (let k = 0; k * per < shots.length; k++) {
    const group = shots.slice(k * per, (k + 1) * per)
    const W = cols * tw, H = Math.ceil(group.length / cols) * (th + 26)
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false })
    const html = `<body style="margin:0;background:#111;display:grid;grid-template-columns:repeat(${cols},${tw}px);font:600 14px monospace;color:#eee">${group.map(s =>
      `<div><div style="height:26px;line-height:26px;padding:0 8px;background:#222">${name} ${s.label}</div><img src="data:image/jpeg;base64,${s.data}" style="display:block;width:${tw}px;height:${th}px"></div>`).join('')}</body>`
    await cdp.send('Page.navigate', { url: 'about:blank' })
    await sleep(200)
    const { frameTree } = await cdp.send('Page.getFrameTree')
    await cdp.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html })
    await sleep(500)
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 })
    const file = path.join(OUT, `sheet-${name}-${k + 1}.jpg`)
    fs.writeFileSync(file, Buffer.from(data, 'base64'))
    out.push(file)
  }
  return out
}

async function main() {
  let server = null, url = opt('url')
  if (!url) {
    const dir = path.resolve(opt('dir', fs.existsSync('dist/index.html') ? 'dist' : '.'))
    if (!fs.existsSync(path.join(dir, 'index.html'))) {
      console.error(`${dir}/index.html yok. Önce derle (npm run build) ya da --url ile çalışan sunucuyu ver.`); process.exit(2)
    }
    server = await serve(dir)
    url = server.url
    console.log(`sunuluyor: ${dir} → ${url}`)
  }
  const exe = findChrome()
  if (!exe) { console.error('Chrome/Chromium bulunamadı (CHROME_PATH ile ver).'); process.exit(2) }
  fs.mkdirSync(OUT, { recursive: true })

  let browser = await launch(exe, GPU_ARGS)
  let renderer = await evaluate(browser.cdp, WEBGL_INFO)
  if (renderer === 'yok') { browser.close(); browser = await launch(exe, SOFT_ARGS); renderer = `${await evaluate(browser.cdp, WEBGL_INFO)} (yazılım)` }
  const { cdp } = browser
  const log = []
  const errors = []
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable'); await cdp.send('Log.enable')
  cdp.on('Runtime.consoleAPICalled', p => { if (['error', 'warning', 'assert'].includes(p.type)) errors.push(`${p.type}: ${p.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 300)}`) })
  cdp.on('Runtime.exceptionThrown', p => errors.push(`exception: ${(p.exceptionDetails.exception?.description || p.exceptionDetails.text || '').slice(0, 300)}`))
  cdp.on('Log.entryAdded', p => { if (p.entry.level === 'error' && !noise(p.entry.url)) errors.push(`log: ${p.entry.text.slice(0, 200)}${p.entry.url ? ' ' + p.entry.url : ''}`) })
  const noise = (u = '') => /\/favicon\.ico(\?|$)/.test(u)   // tarayıcının kendi isteği, sitenin değil
  cdp.on('Network.responseReceived', p => { if (p.response.status >= 400 && !noise(p.response.url)) errors.push(`HTTP ${p.response.status}: ${p.response.url}`) })
  cdp.on('Network.loadingFailed', p => { if (!p.canceled) errors.push(`istek başarısız: ${p.errorText}`) })

  const kill = setTimeout(() => { console.error('zaman aşımı (240 sn)'); browser.close(); server?.srv.close(); process.exit(3) }, 240000)
  const views = [{ name: 'desktop', width: 1440, height: 900, mobile: false }]
  if (flag('mobile')) views.push({ name: 'mobile', width: 390, height: 844, mobile: true })
  const report = { url, renderer, views: [] }
  const allSheets = []
  for (const v of views) {
    const r = await pass(cdp, url, { ...v, log })
    allSheets.push(...await sheets(cdp, r.shots, v))
    report.views.push({ name: v.name, fpsTop: r.fpsTop, fpsEnd: r.fpsEnd, ...r.meta, shots: r.shots.map(s => rel(s.file)) })
  }
  report.sheets = allSheets.map(rel)
  report.errors = [...new Set(errors)].slice(0, 40)
  report.notes = log
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2))
  clearTimeout(kill)
  browser.close(); server?.srv.close()

  console.log(`WebGL: ${renderer}`)
  for (const v of report.views) {
    console.log(`${v.name}: fps üst ${v.fpsTop?.fps} (yavaş kare ${v.fpsTop?.slowFrames}) · son ${v.fpsEnd?.fps} · sayfa ${v.docHeight}px${v.overflowX ? ' · YATAY TAŞMA' : ''}${v.imgsBroken?.length ? ` · kırık görsel: ${v.imgsBroken.join(', ')}` : ''} · canvas ${v.canvases.join(', ') || 'yok'}`)
  }
  console.log(report.errors.length ? `konsol/ağ sorunları (${report.errors.length}):\n  ${report.errors.join('\n  ')}` : 'konsol/ağ sorunu yok')
  if (log.length) console.log(log.join('\n'))
  console.log(`\nÖNCE paftaları oku (Read):\n  ${report.sheets.join('\n  ')}\ntek kareler ve report.json: ${rel(OUT)}/`)
}

main().catch(e => { console.error(`hata: ${e.message}`); process.exit(1) })
