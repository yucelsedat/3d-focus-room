// Token harcamayan demo: gerçek bir MultiAgent koşusunun SSE olay dizisini
// zamanlanmış olarak üretir (aynı reducer'dan geçer). Claude spawn edilmez.
// Tile'da manifest varsa onun rolleriyle, yoksa örnek ekiple oynar.

export const DEMO_MANIFEST = {
  goal: 'index.html açılıyor; kitap eklenebiliyor, günlük sayfa girilebiliyor, haftalık grafik çiziliyor; node test.js hatasız.',
  team: [
    { role: 'arayuz', agentProfile: 'web-frontend-expert', model: 'sonnet', tasks: [{ id: 'ARA-01', text: 'index.html + style.css iskeleti' }, { id: 'ARA-02', text: 'Haftalık grafik bileşeni' }] },
    { role: 'veri', agentProfile: 'generalist-developer', model: 'sonnet', tasks: [{ id: 'VER-01', text: 'localStorage veri katmanı (store.js)' }] },
    { role: 'test', agentProfile: 'test-generator', model: 'haiku', tasks: [{ id: 'TES-01', text: 'test.js: veri katmanı testleri' }] },
  ],
}

const FILES = ['index.html', 'style.css', 'app.js', 'store.js', 'chart.js', 'test.js', 'README.md']

const tool = (name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } })
const say = (text) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } })

// [{ at: ms, ev }] — mutlak zaman çizelgesi.
export function demoTimeline(manifest = DEMO_MANIFEST) {
  const team = (manifest?.team?.length ? manifest.team : DEMO_MANIFEST.team)
  const out = []
  let at = 0
  const push = (dt, ev) => { at += dt; out.push({ at, ev }) }

  push(0, { type: 'crew_reset' })
  push(200, { type: 'architect_start' })
  push(2600, say('Fikir küçük ama üç bağımsız alan var: arayüz, veri ve test.'))
  push(2200, { type: 'architect_done', manifest: { ...manifest, team } })
  push(6500, { type: 'loop_started' })

  let f = 0
  for (const m of team) {
    for (const t of m.tasks || []) {
      const text = typeof t === 'string' ? t : t.text
      push(900, { type: 'ma_orchestrating' })
      push(1100, { type: 'ma_task', role: m.role, task: text, taskId: t.id || null })
      push(2000, say('Önce mevcut dosyalara bakıyorum.'))
      push(1300, tool('Glob', { pattern: '**/*' }))
      push(1500, tool('Write', { file_path: FILES[f++ % FILES.length] }))
      push(1900, tool('Edit', { file_path: FILES[f++ % FILES.length] }))
      push(1600, tool('Bash', { command: 'node test.js' }))
      push(1800, { type: 'ma_task_done', role: m.role, task: text, summary: `${text} tamamlandı.` })
    }
  }

  push(1200, { type: 'ma_task', role: 'code-reviewer', task: 'Projeyi hedefe göre gözden geçir' })
  push(2200, tool('Read', { file_path: 'app.js' }))
  push(1600, tool('Edit', { file_path: 'store.js' }))
  push(1700, { type: 'ma_task_done', role: 'code-reviewer', task: 'review', summary: 'Bir kritik hata düzeltildi.' })
  push(3500, { type: 'loop_verifying' })
  push(4200, { type: 'loop_iteration', recall: { lastCheck: { met: true, reason: 'Tüm koşullar dosyalarda doğrulandı.' } } })
  push(1500, { type: 'loop_done', recall: { status: 'met' } })
  return out
}

// Zaman çizelgesini oynat; durdurma fonksiyonu döner.
export function playDemo(dispatch, manifest, { onEnd } = {}) {
  const timers = demoTimeline(manifest).map(({ at, ev }) => setTimeout(() => dispatch(ev), at))
  const total = demoTimeline(manifest).at(-1).at
  timers.push(setTimeout(() => onEnd?.(), total + 50))
  return () => timers.forEach(clearTimeout)
}
