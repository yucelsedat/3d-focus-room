// Değerlendirici için uygulamayı başlatır ve Playwright MCP yapılandırmasını hazırlar.
//
// Kaynak (anthropics/claude-quickstarts autonomous-coding): üretici projenin kökünde init.sh
// yazar; uygulama onunla başlatılır ve tarayıcıyla uçtan uca test edilir. init.sh yoksa ya da
// sunucu açılmazsa (bizim yedeğimiz): derleme çıktısı (dist/) ya da kök index.html statik sunulur.
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import net from 'net'
import { spawn, spawnSync } from 'child_process'

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.avif': 'image/avif', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.txt': 'text/plain',
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) })
  })
}

function serveStatic(root, port) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      let p
      try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname) } catch { p = '/' }
      let f = path.join(root, p)
      if (!f.startsWith(root)) { res.writeHead(403); return res.end() }
      try { if (fs.statSync(f).isDirectory()) f = path.join(f, 'index.html') } catch {}
      if (!fs.existsSync(f)) f = path.join(root, 'index.html')   // SPA yönlendirmesi
      fs.readFile(f, (err, buf) => {
        if (err) { res.writeHead(404); return res.end() }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' })
        res.end(buf)
      })
    })
    srv.once('error', reject)
    srv.listen(port, '127.0.0.1', () => resolve(srv))
  })
}

async function waitHttp(url, ms, isAlive) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (isAlive && !isAlive()) return false
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(3000) })
      if (r.status < 500) return true
    } catch {}
    await new Promise(r => setTimeout(r, 1000))
  }
  return false
}

// → { url, how: 'init.sh'|'dist'|'root', stop(), log } | { error }
export async function startApp(dir, { logFile, readyMs = 240_000 } = {}) {
  const port = await freePort()
  const url = `http://127.0.0.1:${port}/`
  const log = logFile || path.join(dir, '.focusroom', 'qa', 'uygulama.log')
  try { fs.mkdirSync(path.dirname(log), { recursive: true }) } catch {}

  if (fs.existsSync(path.join(dir, 'init.sh'))) {
    const fd = fs.openSync(log, 'w')
    const proc = spawn('bash', ['init.sh'], {
      cwd: dir, detached: true, stdio: ['ignore', fd, fd],
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', BROWSER: 'none', CI: '1' },
    })
    fs.closeSync(fd)
    let alive = true
    proc.on('exit', () => { alive = false })
    const stop = () => { try { process.kill(-proc.pid, 'SIGTERM') } catch {} }
    if (await waitHttp(url, readyMs, () => alive)) return { url, how: 'init.sh', stop, log }
    stop()
  }

  // Yedek: derleme çıktısı ya da kök index.html.
  const pkg = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) } catch { return null } })()
  if (pkg?.scripts?.build) {
    spawnSync('npm', ['run', 'build'], { cwd: dir, timeout: 300_000, stdio: 'ignore', env: { ...process.env, CI: '1' } })
  }
  for (const [sub, how] of [['dist', 'dist'], ['build', 'dist'], ['.', 'root']]) {
    const root = path.resolve(dir, sub)
    if (!fs.existsSync(path.join(root, 'index.html'))) continue
    const srv = await serveStatic(root, port)
    return { url, how, stop: () => { try { srv.close() } catch {} }, log }
  }
  return { error: 'Uygulama başlatılamadı: init.sh sunucu açmadı ve sunulacak index.html (dist/ ya da kök) yok.' }
}

function findChrome() {
  const c = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  return c.find(p => p && fs.existsSync(p)) || null
}

// Değerlendiricinin Playwright MCP sunucusu: sistem Chrome'u GPU açık (WebGL gerçek sürücüde;
// swiftshader'a düşen headless Chrome 3D sahnede dakikalarca bekletiyordu — çiçek koşusu 3).
export function playwrightMcpServer({ pkg, outputDir, key }) {
  const exe = findChrome()
  const cfg = {
    browser: {
      browserName: 'chromium',
      launchOptions: {
        headless: true,
        ...(exe ? { executablePath: exe } : {}),
        args: ['--headless=new', '--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'],
      },
      contextOptions: { viewport: { width: 1440, height: 900 } },
    },
    outputDir,
  }
  const p = path.join(os.tmpdir(), `focus-room-pw-${String(key).replace(/[^\w-]/g, '_')}.json`)
  fs.writeFileSync(p, JSON.stringify(cfg), { mode: 0o600 })
  return { type: 'stdio', command: 'npx', args: ['-y', pkg, '--config', p, '--isolated'] }
}
