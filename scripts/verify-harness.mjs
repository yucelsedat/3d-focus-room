// Planlayıcı → üretici → değerlendirici: uygulama başlatıcı ve Playwright yapılandırması.
// Model çağrısı YOK. Çalıştır: node scripts/verify-harness.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startApp, playwrightMcpServer } from '../server/harnessApp.js'
import { PLAYWRIGHT_MCP } from '../server/harness.js'

let passed = 0
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`) }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-verify-'))
const mk = (name, files) => {
  const d = path.join(tmp, name)
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true })
    fs.writeFileSync(path.join(d, rel), text)
  }
  return d
}

console.log('uygulama başlatıcı')
await test('init.sh: $PORT üzerinde sunucu açar → init.sh yolu; durdurunca kapanır', async () => {
  const d = mk('init', { 'init.sh': 'cd www && exec python3 -m http.server "$PORT" --bind 127.0.0.1\n', 'www/index.html': '<h1>init</h1>' })
  const app = await startApp(d, { readyMs: 20_000 })
  assert.equal(app.how, 'init.sh')
  assert.ok((await (await fetch(app.url)).text()).includes('<h1>init</h1>'))
  app.stop()
  await new Promise(r => setTimeout(r, 800))
  await assert.rejects(fetch(app.url, { signal: AbortSignal.timeout(1500) }))
})

await test('init.sh sunucu açmadan biterse dist/ statik sunulur (SPA yönlendirmeli)', async () => {
  const d = mk('dist', { 'init.sh': 'echo hata; exit 1\n', 'dist/index.html': '<h1>dist</h1>', 'dist/a.js': 'x' })
  const app = await startApp(d, { readyMs: 5_000 })
  assert.equal(app.how, 'dist')
  assert.ok((await (await fetch(app.url + 'olmayan/yol')).text()).includes('<h1>dist</h1>'))
  assert.equal((await fetch(app.url + 'a.js')).headers.get('content-type'), 'text/javascript')
  app.stop()
})

await test('derleme yoksa kök index.html; hiçbiri yoksa açık hata', async () => {
  const d = mk('root', { 'index.html': '<h1>kök</h1>' })
  const app = await startApp(d)
  assert.equal(app.how, 'root')
  app.stop()
  const e = await startApp(mk('bos', { 'README.md': 'x' }))
  assert.ok(e.error && e.error.includes('init.sh'))
})

await test('Playwright MCP: sabit sürüm, GPU bayrakları, çıktı klasörü, izole profil', async () => {
  const srv = playwrightMcpServer({ pkg: PLAYWRIGHT_MCP, outputDir: '/x/qa', key: 'oda/1' })
  assert.equal(srv.command, 'npx')
  assert.deepEqual(srv.args.slice(0, 2), ['-y', PLAYWRIGHT_MCP])
  assert.ok(srv.args.includes('--isolated'))
  const cfg = JSON.parse(fs.readFileSync(srv.args[srv.args.indexOf('--config') + 1], 'utf8'))
  assert.equal(cfg.outputDir, '/x/qa')
  assert.ok(cfg.browser.launchOptions.args.includes('--use-angle=gl'))
  assert.deepEqual(cfg.browser.contextOptions.viewport, { width: 1440, height: 900 })
})

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} kontrol geçti`)
