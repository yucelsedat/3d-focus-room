// MultiAgent git izolasyonu — görev başına worktree, kilitli merge, diff'li review.
//
// Desen: enciyo/AgentOfficeHQ (MIT) `gitIsolation.ts` — "her iş kendi branch'inde,
// bitince --no-ff merge, çakışmada merge --abort". Bu projeye göre farklar:
//   • Worktree'ler proje klasörünün DIŞINDA (room-projects/.worktrees/...) — doğrulayıcı
//     ve aynı odadaki diğer tile'lar kopyaları görmez/taramaz.
//   • Yalnız BİZİM kurduğumuz depoda otomatik commit yapılır (focusroom.managed=true).
//     Kullanıcının kendi git deposu olan klasöre dokunulmaz → paralel mod kapanır.
//   • .recall (loop checkpoint'i) ve bağımlılık/derleme klasörleri commit'e girmez —
//     girseydi her merge recall dosyasında çakışırdı.
//
// Tüm çağrılar senkron ve zaman aşımlı (oda projeleri küçük; ms mertebesi).
// Hata fırlatan tek yer `git()`; dışa açık fonksiyonlar sonuç nesnesi döner.
import fs from 'fs'
import path from 'path'
import { execFile, execFileSync } from 'child_process'

// Commit'ler kullanıcının git kimlik ayarına bağlı olmasın (AgentOfficeHQ ile aynı gerekçe).
const IDENTITY = ['-c', 'user.name=Focus Room', '-c', 'user.email=focus-room@localhost', '-c', 'commit.gpgsign=false']

// Commit'e girmeyecekler. Sonda "/" YOK: worktree'deki node_modules bir SYMLINK'tir ve
// "node_modules/" deseni yalnız klasörle eşleşir — symlink commit'e sızardı.
const EXCLUDES = ['node_modules', '.focusroom', '.next', '.nuxt', '.svelte-kit', 'dist', 'build', 'out', 'coverage', '.cache', '.turbo', '.vite', '.recall', '*.log', '.DS_Store']

// Review diff'inden çıkarılan gürültü (stat'ta görünür, patch'te değil).
const PATCH_NOISE = [':(exclude)package-lock.json', ':(exclude)pnpm-lock.yaml', ':(exclude)yarn.lock', ':(exclude)*.min.js', ':(exclude)*.map']

function git(cwd, args, { timeout = 30000, maxBuffer = 16 * 1024 * 1024 } = {}) {
  return execFileSync('git', [...IDENTITY, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout, maxBuffer }).trim()
}

function tryGit(cwd, args, opts) {
  try { return { ok: true, out: git(cwd, args, opts) } }
  catch (e) { return { ok: false, out: String(e.stderr || e.stdout || e.message || '').trim(), code: e.code } }
}

let gitChecked = null
export function gitAvailable() {
  if (gitChecked === null) gitChecked = tryGit(process.cwd(), ['--version']).ok
  return gitChecked
}

// Klasörü kendi git deposu yap (yoksa). Döner: { ok, managed, trunk, error }.
// managed=false → klasör kullanıcının deposu (veya üst bir depoya ait, ignore edilmemiş):
// otomatik commit/merge YAPILMAZ, çağıran sıralı moda düşer.
export function ensureRepo(dir) {
  if (!gitAvailable()) return { ok: false, managed: false, error: 'git bulunamadı' }
  try {
    fs.mkdirSync(dir, { recursive: true })
    const real = fs.realpathSync(dir)
    const top = tryGit(dir, ['rev-parse', '--show-toplevel'])
    const ownRepo = top.ok && path.resolve(top.out) === real
    if (ownRepo) {
      const managed = tryGit(dir, ['config', '--get', 'focusroom.managed']).out === 'true'
      if (!managed) return { ok: true, managed: false, trunk: tryGit(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).out }
    } else {
      // Üst depo bu klasörü ignore ediyorsa (room-projects/ böyle) kendi deposunu kur.
      // Ignore EDİLMEYEN bir alt klasörse kullanıcının deposudur → dokunma.
      if (top.ok) {
        const rel = path.relative(top.out, real)
        if (!tryGit(top.out, ['check-ignore', '-q', rel + '/']).ok) return { ok: true, managed: false, trunk: null }
      }
      git(dir, ['init', '-q'])
      git(dir, ['config', 'focusroom.managed', 'true'])
    }
    writeExcludes(dir)
    if (!tryGit(dir, ['rev-parse', '--verify', 'HEAD']).ok) {
      git(dir, ['add', '-A'])
      git(dir, ['commit', '-q', '--allow-empty', '-m', 'focus-room: başlangıç'])
    }
    // Yarım kalmış bir merge trunk'ı kilitlemesin (önceki çökme).
    if (fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD'))) tryGit(dir, ['merge', '--abort'])
    return { ok: true, managed: true, trunk: git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']) }
  } catch (e) {
    return { ok: false, managed: false, error: String(e.stderr || e.message || e).slice(0, 300) }
  }
}

function writeExcludes(dir) {
  const file = path.join(dir, '.git', 'info', 'exclude')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  const have = new Set(cur.split('\n').map(s => s.trim()))
  const add = EXCLUDES.filter(e => !have.has(e))
  if (add.length) fs.appendFileSync(file, `\n# focus-room (multiagent)\n${add.join('\n')}\n`)
}

// Çalışma ağacında değişiklik varsa hepsini commit'le; HEAD sha'sını döner.
// Hem "dalga öncesi" anlık görüntü hem de dışarıdan (başka tile/kullanıcı) gelen
// değişiklikleri merge'den önce kayda geçirmek için kullanılır.
export function snapshot(dir, message) {
  tryGit(dir, ['add', '-A'])
  if (tryGit(dir, ['status', '--porcelain']).out) tryGit(dir, ['commit', '-q', '-m', message])
  return tryGit(dir, ['rev-parse', 'HEAD']).out
}

export function head(dir) { return tryGit(dir, ['rev-parse', 'HEAD']).out }

// Görev worktree'si: trunk'ın ŞU ANKİ HEAD'inden yeni branch. Branch zaten varsa
// (çökme sonrası devam) onu bağlar. node_modules trunk'tan symlink'lenir —
// paralel görevlerin install yapmaması bu yüzden şart (worker prompt'u bunu söyler).
export function addWorktree(dir, wtPath, branch) {
  tryGit(dir, ['worktree', 'prune'])
  fs.mkdirSync(path.dirname(wtPath), { recursive: true })
  if (!fs.existsSync(path.join(wtPath, '.git'))) {
    const exists = tryGit(dir, ['rev-parse', '--verify', `refs/heads/${branch}`]).ok
    git(dir, ['worktree', 'add', '-q', ...(exists ? [wtPath, branch] : ['-b', branch, wtPath])])
  }
  const nm = path.join(dir, 'node_modules')
  const link = path.join(wtPath, 'node_modules')
  if (fs.existsSync(nm) && !fs.existsSync(link)) {
    try { fs.symlinkSync(nm, link, 'dir') } catch {}
  }
  return { path: wtPath, branch, base: git(wtPath, ['rev-parse', 'HEAD']) }
}

export function commitAll(wtPath, message) {
  tryGit(wtPath, ['add', '-A'])
  // MERGE_HEAD varsa (çakışma çözümü) bu commit merge'ü tamamlar.
  const r = tryGit(wtPath, ['commit', '-q', '--no-edit', '-m', message])
  return { committed: r.ok, error: r.ok ? '' : r.out }
}

// Branch'i trunk'a --no-ff ile birleştir. Çakışmada trunk'ı ASLA yarım bırakma.
// Döner: { merged, conflict, files, error, commit }
export function mergeInto(dir, branch, message) {
  const ahead = Number(tryGit(dir, ['rev-list', '--count', `HEAD..${branch}`]).out) || 0
  if (!ahead) return { merged: true, conflict: false, files: [], changed: [], error: '', commit: head(dir), unchanged: true }
  const r = tryGit(dir, ['merge', '-q', '--no-ff', '--no-edit', '-m', message, branch])
  if (r.ok) {
    // Merge commit'in ilk ebeveyni = eski trunk → bu birleştirmenin getirdiği dosyalar.
    const changed = tryGit(dir, ['diff', '--name-only', 'HEAD^1', 'HEAD']).out.split('\n').filter(Boolean)
    return { merged: true, conflict: false, files: [], changed, error: '', commit: head(dir) }
  }
  const files = tryGit(dir, ['diff', '--name-only', '--diff-filter=U']).out.split('\n').filter(Boolean)
  tryGit(dir, ['merge', '--abort'])
  return { merged: false, conflict: files.length > 0, files, error: r.out.slice(0, 500), commit: '' }
}

// Çakışma çözümü: trunk'ı worktree'ye birleştir; çakışan dosyalarda işaretler kalır,
// worker onları çözer. Döner: { clean, files } — clean=true ise merge zaten commit'lendi.
export function mergeTrunkIntoWorktree(wtPath, trunk) {
  const r = tryGit(wtPath, ['merge', '-q', '--no-edit', trunk])
  if (r.ok) return { clean: true, files: [] }
  const files = tryGit(wtPath, ['diff', '--name-only', '--diff-filter=U']).out.split('\n').filter(Boolean)
  if (!files.length) { tryGit(wtPath, ['merge', '--abort']); throw new Error(`worktree'ye trunk birleştirilemedi: ${r.out.slice(0, 300)}`) }
  return { clean: false, files }
}

// Çözüm sonrası dosyalarda çakışma işareti kaldı mı? (işaretli kod trunk'a girmesin)
export function leftoverMarkers(wtPath, files) {
  const bad = []
  for (const f of files) {
    try {
      const t = fs.readFileSync(path.join(wtPath, f), 'utf8')
      if (/^(<{7}|>{7})( |$)/m.test(t)) bad.push(f)
    } catch {}
  }
  return bad
}

export function removeWorktree(dir, wtPath, branch) {
  tryGit(dir, ['worktree', 'remove', '--force', wtPath])
  try { fs.rmSync(wtPath, { recursive: true, force: true }) } catch {}
  tryGit(dir, ['worktree', 'prune'])
  if (branch) tryGit(dir, ['branch', '-D', branch])
}

// Merge package.json/lockfile getirdiyse bağımlılıkları TRUNK'ta kur (worker değil sistem
// kurar — arxdsilva/agent-office "lead pre-installs every dependency" kuralı). Paralel
// worktree'ler trunk'ın node_modules'ünü symlink'ler; iki worker'ın aynı anda install
// yapıp lockfile/node_modules'ü bozması böylece imkânsız. Async: event loop'u kilitlemez.
export const DEP_FILES = ['package.json', 'package-lock.json']
export function needsInstall(changed) {
  return (changed || []).some(f => DEP_FILES.includes(f))
}
export function installDeps(dir, { timeoutMs = 240000 } = {}) {
  return new Promise((resolve) => {
    if (!fs.existsSync(path.join(dir, 'package.json'))) return resolve({ ok: true, skipped: true })
    const lock = fs.existsSync(path.join(dir, 'package-lock.json'))
    execFile('npm', [lock ? 'ci' : 'install', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: dir, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, _out, stderr) => {
      resolve(err ? { ok: false, error: String(stderr || err.message).trim().slice(-400) } : { ok: true })
    })
  })
}

// Tile silinince: o tile'ın tüm görev worktree'leri ve ma/<mediaId>/* branch'leri.
export function dropMediaWorktrees(dir, wtRoot, mediaId) {
  try {
    for (const name of fs.readdirSync(wtRoot)) {
      if (name.startsWith(`${mediaId}-`)) fs.rmSync(path.join(wtRoot, name), { recursive: true, force: true })
    }
  } catch {}
  if (!fs.existsSync(path.join(dir, '.git'))) return
  tryGit(dir, ['worktree', 'prune'])
  const branches = tryGit(dir, ['for-each-ref', '--format=%(refname:short)', `refs/heads/ma/${mediaId}/`]).out.split('\n').filter(Boolean)
  for (const b of branches) tryGit(dir, ['branch', '-D', b])
}

// Review için koşunun değişiklikleri: stat her zaman, patch tavanın altındaysa.
// Döner: { stat, patch, truncated }
export function diffSince(dir, base, maxPatchBytes) {
  const stat = tryGit(dir, ['-c', 'core.quotePath=false', 'diff', '--no-color', '--stat=120', base, 'HEAD']).out
  if (!stat) return { stat: '', patch: '', truncated: false }
  const p = tryGit(dir, ['-c', 'core.quotePath=false', 'diff', '--no-ext-diff', '--no-color', '--no-renames', base, 'HEAD', '--', '.', ...PATCH_NOISE], { maxBuffer: maxPatchBytes })
  if (p.ok) return { stat, patch: p.out, truncated: false }
  // ENOBUFS → patch tavanı aştı: yalnız stat ver, reviewer dosyaları kendisi açar.
  return { stat, patch: '', truncated: true }
}

// Değişiklik turu "Geri al" (DEGISIKLIK-TURU-PLAN.md Aşama 3): izlenen dosyaları `to`
// commit'indeki hâline getirip YENİ bir commit olarak kaydeder — geçmiş silinmez, geri alma
// da geri alınabilir. `git revert` kullanılmaz: ekip turunun merge commit'leri aralıkla
// revert edilemez (-m ister). Ignore'daki dosyalar (node_modules, .recall, .focusroom) kalır.
// Önkoşul çağıranda: çalışma ağacı temiz ve HEAD beklenen commit. Döner: { ok, commit, error }.
export function isClean(dir) {
  const r = tryGit(dir, ['status', '--porcelain'])
  return r.ok && !r.out
}

export function restoreTree(dir, to, message) {
  const r = tryGit(dir, ['read-tree', '-u', '--reset', to])
  if (!r.ok) {
    tryGit(dir, ['read-tree', '-u', '--reset', 'HEAD'])
    return { ok: false, error: r.out.slice(0, 300) }
  }
  if (!tryGit(dir, ['status', '--porcelain']).out) return { ok: true, commit: head(dir), unchanged: true }
  const c = tryGit(dir, ['commit', '-q', '-m', message])
  if (!c.ok) return { ok: false, error: c.out.slice(0, 300) }
  return { ok: true, commit: head(dir) }
}
