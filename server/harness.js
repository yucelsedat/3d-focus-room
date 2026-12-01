// Planlayıcı → Üretici → Değerlendirici (Agent Setups "kitabına göre" yapısı).
//
// Kaynak: Anthropic, "Harness design for long-running application development" (2026-03-24)
//   https://www.anthropic.com/engineering/harness-design-long-running-apps
//   - Planlayıcı: 1-4 cümlelik fikri iddialı bir ÜRÜN TANIMINA genişletir; ürün bağlamı ve üst düzey
//     teknik tasarımda kalır, ayrıntılı uygulama görevi yazmaz ("yanlış ayrıntı aşağıya yayılır").
//     Tasarım dilini frontend-design skill'iyle tanımın parçası olarak yazar.
//   - Üretici: TEK ajan, tüm yapım boyunca TEK SÜREKLİ oturum (Opus 4.6+ ile sprint ayrıştırması
//     kaldırıldı; bağlam otomatik sıkıştırmayla). Teslimden önce kendi işini kontrol eder; git kullanır.
//   - Değerlendirici: ayrı ajan; çalışan uygulamayı Playwright MCP ile kullanıcı gibi gezer, her
//     ölçüte puan verir; ölçütlerden biri eşiğin altındaysa tur başarısızdır ve ayrıntılı geri
//     bildirim üreticiye döner. Ölçütler üreticiye de verilir. Şüpheci olacak biçimde yönlendirilir.
//   - Ajanlar dosyalar üzerinden konuşur. Üretim turu → QA turu, örnekte 3 tur.
// Ek kaynaklar: Cognition "Multi-Agents: What's Actually Working" (2026-04-22) — yazan tek ajan,
// inceleyen temiz bağlamla daha iyi; anthropics/claude-quickstarts autonomous-coding —
// init.sh, ilerleme dosyası, git commit'leri, tarayıcıyla uçtan uca doğrulama.
//
// Kaynakta OLMAYAN, bizim seçimlerimiz (açıkça işaretli): eşik varsayılanı 7/10, en fazla 3 tur,
// Türkçe yönergeler, uygulamayı sistemin init.sh / statik sunucuyla başlatması.

export const GENERATOR = 'uretici'
export const EVALUATOR = 'degerlendirici'
export const HARNESS_ROUNDS = 3                 // örnek koşuda 3 üretim + 3 QA turu
export const DEFAULT_THRESHOLD = 7              // kaynakta sayı yok — bizim seçimimiz
export const PLAYWRIGHT_MCP = '@playwright/mcp@0.0.86'

export const SPEC_FILE = '.focusroom/urun-tanimi.md'
export const CRITERIA_FILE = '.focusroom/olcutler.md'
export const PROGRESS_FILE = '.focusroom/ilerleme.md'
export const qaFile = (n) => `.focusroom/qa/tur-${n}.md`

// Kaynaktaki iki ölçüt seti. Görsel (site/arayüz): tasarım kalitesi ve özgünlük ağırlıklı —
// Claude işçilik ve işlevsellikte zaten iyi, tasarım/özgünlükte sıradan kalıyor.
export const VISUAL_CRITERIA = [
  { id: 'tasarim', name: 'Tasarım kalitesi', threshold: DEFAULT_THRESHOLD,
    description: 'Tasarım parçaların toplamı değil bütünlüklü mü? Renkler, tipografi, düzen, görseller ve ayrıntılar birlikte ayırt edici bir ruh hâli ve kimlik oluşturuyor mu?' },
  { id: 'ozgunluk', name: 'Özgünlük', threshold: DEFAULT_THRESHOLD,
    description: 'Özel, bilinçli tasarım kararlarının izi var mı, yoksa şablon düzenler, kütüphane varsayılanları ve yapay zekâ kalıpları mı? Değiştirilmemiş hazır bileşenler ya da beyaz kartlar üstünde mor gradyan gibi "AI slop" işaretleri bu ölçütte başarısızdır.' },
  { id: 'iscilik', name: 'İşçilik', threshold: DEFAULT_THRESHOLD,
    description: 'Teknik uygulama: tipografi hiyerarşisi, boşluk tutarlılığı, renk uyumu, kontrast oranları; masaüstü ve mobilde taşma, kesilen metin, kırık görsel yok. Temeller kırıksa başarısızdır.' },
  { id: 'islevsellik', name: 'İşlevsellik', threshold: DEFAULT_THRESHOLD,
    description: 'Estetikten bağımsız kullanılabilirlik: kullanıcı arayüzün ne yaptığını anlıyor, ana eylemleri buluyor ve işleri tahmin etmeden tamamlayabiliyor mu? Tanımdaki her özellik gerçekten çalışıyor mu; konsol hatası yok mu?' },
]
export const APP_CRITERIA = [
  { id: 'urun_derinligi', name: 'Ürün derinliği', threshold: DEFAULT_THRESHOLD,
    description: 'Tanımdaki özellikler gerçekten ve derinlemesine uygulanmış mı, yoksa göstermelik/yarım (yalnız görüntü, düğmesi çalışmayan) mı?' },
  { id: 'islevsellik', name: 'İşlevsellik', threshold: DEFAULT_THRESHOLD,
    description: 'Kullanıcı akışları uçtan uca çalışıyor mu: arayüz etkileşimleri, API uçları, veri durumu; uç durumlar ve hata hâlleri; konsol hatası yok.' },
  { id: 'gorsel_tasarim', name: 'Görsel tasarım', threshold: DEFAULT_THRESHOLD,
    description: 'Tutarlı ve ayırt edici bir görsel kimlik; okunur tipografi, düzgün boşluklar, kullanılabilir düzen; şablon görünümü yok.' },
  { id: 'kod_kalitesi', name: 'Kod kalitesi', threshold: DEFAULT_THRESHOLD,
    description: 'Okunur, modüler, tekrarsız kod; derleme ve testler temiz; gizli anahtar ya da ölü kod yok.' },
]

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/
const TR = { 'ı': 'i', 'İ': 'i', 'ş': 's', 'ğ': 'g', 'ü': 'u', 'ö': 'o', 'ç': 'c' }
const slugId = (x) => String(x || '').toLocaleLowerCase('tr').replace(/[ıİşğüöç]/g, (c) => TR[c] || c)
  .replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32)

export function normalizeCriteria(list, fallback = VISUAL_CRITERIA) {
  const out = []
  for (const c of Array.isArray(list) ? list : []) {
    if (!c || typeof c !== 'object') continue
    const name = typeof c.name === 'string' ? c.name.trim().slice(0, 60) : ''
    const description = typeof c.description === 'string' ? c.description.trim().slice(0, 600) : ''
    if (!name || !description) continue
    let id = ID_RE.test(String(c.id || '')) ? String(c.id) : slugId(c.id || name)
    if (!id || out.some(x => x.id === id)) id = `olcut_${out.length + 1}`
    const t = Math.round(Number(c.threshold))
    out.push({ id, name, description, threshold: t >= 1 && t <= 10 ? t : DEFAULT_THRESHOLD })
    if (out.length >= 6) break
  }
  return out.length >= 2 ? out : fallback.map(c => ({ ...c }))
}

export const harnessGoal = (criteria) =>
  `Bağımsız değerlendirici çalışan uygulamayı tarayıcıda test eder; her ölçüt eşiğini geçmeli: ${criteria.map(c => `${c.name} ≥ ${c.threshold}/10`).join(', ')}.`

// Planlayıcı çıktısı → kayıtlı plan. Eski görev planları (tasks) bu yoldan geçmez.
export function normalizeHarnessPlan(plan, { visual = true } = {}) {
  if (!plan || typeof plan !== 'object') return null
  const spec = typeof plan.spec === 'string' ? plan.spec.trim().slice(0, 60_000) : ''
  if (!spec) return null
  const stack = (Array.isArray(plan.stack) ? plan.stack : []).filter(x => typeof x === 'string' && x.trim()).map(x => x.trim().slice(0, 60)).slice(0, 12)
  const criteria = normalizeCriteria(plan.criteria, visual ? VISUAL_CRITERIA : APP_CRITERIA)
  return { mode: 'harness', stack, spec, criteria, goal: harnessGoal(criteria) }
}

export const isHarnessPlan = (plan) => plan?.mode === 'harness' && typeof plan.spec === 'string' && plan.spec.trim().length > 0

export function criteriaMarkdown(criteria) {
  return `# Değerlendirme ölçütleri\n\nDeğerlendirici çalışan uygulamayı tarayıcıda kullanarak her ölçüte 1–10 arası puan verir. Ölçütlerden BİRİ bile eşiğin altındaysa tur başarısızdır.\n\n${criteria.map(c => `## ${c.name} (\`${c.id}\`) — eşik ${c.threshold}/10\n${c.description}\n`).join('\n')}`
}

// ── Rol profilleri (.claude/agents/*.md) — sistem yazar, kullanıcı Ajanlar sütunundan düzenler ──

export const GENERATOR_BODY = `Sen bu projenin TEK geliştiricisisin (üretici). Ürünün tamamını sen yazarsın; başka hiçbir ajan dosyalara yazmaz. Ayrı bir değerlendirici, işini çalışan uygulamada test edip puanlayacak.

Çalışma biçimi:
- Ürün tanımı (${SPEC_FILE}) neyin yapılacağını söyler; NASIL yapılacağı senin kararın. Tanımı iddialı tut: özellikleri göstermelik ya da yarım bırakma — değerlendirici en çok "görünüyor ama çalışmıyor" ve "taslak bırakılmış" özellikleri yakalar.
- Değerlendirme ölçütleri (${CRITERIA_FILE}) senin de hedefindir. Tasarımda güvenli, tahmin edilebilir şablon düzenlerinden kaçın; bilinçli, ayırt edici kararlar ver.
- Özellik özellik ilerle; her anlamlı parçadan sonra git commit at ve ${PROGRESS_FILE} dosyasına ne yaptığını, kalan işi ve önemli kararları yaz (bağlam sıfırlanırsa devam bu dosyadan yapılır).
- Projenin kökünde init.sh olsun: bağımlılıkları kurar, gerekiyorsa derler ve uygulamayı $PORT ortam değişkenindeki portta (yoksa 5173) 127.0.0.1 üzerinde ÖN PLANDA başlatır — komut, sunucu açık kaldığı sürece çalışır. Değerlendirici uygulamayı bununla açar.
- Teslim etmeden önce kendi işini çalışan uygulamada kontrol et (varsa gorsel-inceleme skill'inin aracıyla ekran görüntüsü al ve bak); bariz hataları teslimden önce düzelt. Kontrol çıktılarını (ekran görüntüsü, günlük) proje köküne değil .focusroom/ altına kaydet.
- Uzun komutları (kurulum, indirme, derleme, görsel işleme) ön planda çalıştır, Bash timeout'unu gerektiği kadar yükselt (en fazla 600000 ms). Arka plana (run_in_background, &, nohup) atma — tur bitince arka plan işleri durdurulur.
- Soru sorma, onay bekleme; otonom çalış.`

export const EVALUATOR_BODY = `Sen bağımsız bir QA ve tasarım değerlendiricisisin. Kodu sen yazmadın ve DÜZELTMEZSİN: proje dosyalarını değiştirme, yalnız değerlendir.

Görevin, çalışan uygulamayı gerçek bir kullanıcı gibi kullanıp ölçütlere göre dürüst ve ŞÜPHECİ bir puan vermek. Değerlendiricilerin bilinen iki hatası var, ikisinden de kaçın:
1. Gerçek bir sorunu bulup sonra "çok önemli değil" diye kendini ikna etmek ve işi yine de onaylamak. Bulduğun sorun ölçütü etkiliyorsa puanı düşür.
2. Yüzeysel test: yalnız ilk ekrana bakmak. Her özelliği tıkla, yaz, kaydır, uç durumları dene, mobil boyutu da test et.

Bulgularını üreticinin ek araştırma yapmadan düzeltebileceği kadar somut yaz: ne beklendi, ne oldu, nerede (sayfa bölümü, seçici, mümkünse dosya:satır).`

// ── Tur yönergeleri ───────────────────────────────────────────────────────────

// 2026-12-01: 7 GB'lık makinede rembg ile 41 fotoğrafın toplu kırpılması belleği bitirdi;
// systemd-oomd terminal kapsamını (sunucu + Vite + üretici) topluca öldürdü.
export const machineLine = ({ ramGb, cpus }) =>
  `\nMakine: ${ramGb} GB RAM, ${cpus} çekirdek. Bellek yoğun yerel işler (rembg/torch/onnx gibi ML modelleri, toplu görsel/video işleme, büyük paket kurulumları) bu makinede bellek yetmezliğine yol açıp sistemin sunucuyla birlikte tüm süreçleri öldürmesine neden olabilir. Önce hazır şeffaf/kesik görsel ve hafif kaynakları kullan; yerel model şartsa küçük partilerle ve tek iş parçacığıyla çalıştır, büyük sanal ortamları proje dışına (ör. ~/.cache) kur.\n`


const toolLines = ({ skills = [], mcp = [], mcpHints = {} }) => {
  let s = ''
  if (skills.length) s += `\nBu odada kurulu skill'ler: ${skills.map(x => `"${x}"`).join(', ')}. İlgili işe başlamadan ÖNCE Skill aracıyla çağır ve yönergesini uygula (ör. arayüz/tasarım yazmadan önce frontend-design; teslimden önce gorsel-inceleme).\n`
  if (mcp.length) s += `\nKullanabileceğin MCP sunucuları: ${mcp.map(x => mcpHints[x] ? `${x} (${mcpHints[x]})` : x).join(', ')}. Araç şemaları ertelenmiş olabilir: önce ToolSearch ile sunucu adını ara.\n`
  return s
}

export function generatorPrompt({ round, maxRounds, idea = '', prevQa = null, skills, mcp, mcpHints, machine = null }) {
  let p = `# Üretim turu ${round}/${maxRounds}\n`
  if (round === 1) {
    p += `\n## Yön bul\npwd, dosya listesi, ${SPEC_FILE}, ${CRITERIA_FILE}, varsa ${PROGRESS_FILE} ve git log'a bak.\n`
    if (idea) p += `\n## Kullanıcının fikri (özgün metin)\n${idea}\n`
    p += `\n## İş\nÜrün tanımındaki ürünün TAMAMINI yap. Tanımdaki tasarım dilini uygula. Bitirmeden önce init.sh'ın uygulamayı başlattığını ve uygulamanın çalıştığını kendin doğrula, işini commit'le ve ${PROGRESS_FILE} dosyasını güncelle.\n`
  } else {
    p += `\n## Değerlendirici geri bildirimi\nTur ${round - 1} raporu: ${qaFile(round - 1)} — önce bu dosyayı oku.\n`
    if (prevQa) p += `Puanlar: ${prevQa.scoreLine}\nSonuç: ${prevQa.pass ? 'geçti' : 'BAŞARISIZ'} — eşik altı: ${prevQa.failing.join(', ') || 'yok'}\n`
    p += `\n## İş\n1. Stratejik karar ver ve ${PROGRESS_FILE} dosyasına gerekçesiyle yaz: puanlar iyi gidiyorsa mevcut yönü İYİLEŞTİR; yaklaşım işe yaramıyorsa tamamen farklı bir estetiğe/yaklaşıma GEÇ.\n2. Raporun kritik ve önemli bulgularının hepsini düzelt; eşik altı ölçütleri öncele.\n3. Teslimden önce düzeltmeleri çalışan uygulamada kendin doğrula, commit'le, ${PROGRESS_FILE} dosyasını güncelle.\n`
  }
  p += toolLines({ skills, mcp, mcpHints })
  if (machine) p += machineLine(machine)
  p += `\nBittiğinde ne yaptığını en fazla 5 cümleyle özetle.`
  return p
}

export function evaluatorPrompt({ round, maxRounds, url, criteria, prevQaPath = null }) {
  const ids = criteria.map(c => `"${c.id}": <1-10>`).join(', ')
  return `# Değerlendirme turu ${round}/${maxRounds}

Uygulama çalışıyor: ${url}

Önce ${SPEC_FILE} (ne yapılmalıydı) ve ${CRITERIA_FILE} (nasıl puanlanacak) dosyalarını oku.${prevQaPath ? ` Önceki turun raporu ${prevQaPath}: oradaki bulguların düzelip düzelmediğini de kontrol et.` : ''}

Playwright MCP araçlarıyla (önce ToolSearch ile "playwright" ara) uygulamayı kullan:
- Masaüstü (1440×900) ve mobil (390×844, browser_resize) boyutlarında gez; her önemli ekranın ve bölümün ekran görüntüsünü alıp incele.
- Tanımdaki her özelliği gerçekten dene: tıkla, yaz, kaydır, klavyeyle gez; uç durumları dene.
- Konsol hatalarını ve başarısız ağ isteklerini kontrol et (browser_console_messages, browser_network_requests).
- Kaynak kodu yalnız bir hatanın nedenini göstermek için oku. Dosya değiştirme.

Her ölçüte 1–10 puan ver. Puanın eşiğin altındaysa nedenini bulgu olarak yaz.

Yanıtının SONUNDA tam olarak şu biçimde tek bir JSON bloğu olsun:
\`\`\`json
{"scores": {${ids}}, "findings": [{"severity": "kritik|onemli|kucuk", "criterion": "<ölçüt id>", "text": "<beklenen, olan, nerede>"}], "summary": "<2-3 cümle genel değerlendirme>"}
\`\`\``
}

// ── Değerlendirme sonucu ──────────────────────────────────────────────────────

function lastJsonBlock(text) {
  const s = String(text || '')
  const fenced = [...s.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map(m => m[1])
  const candidates = fenced.length ? fenced.reverse() : []
  const brace = s.lastIndexOf('{"scores"')
  if (brace >= 0) candidates.push(s.slice(brace))
  for (const c of candidates) {
    const start = c.indexOf('{'), end = c.lastIndexOf('}')
    if (start < 0 || end <= start) continue
    try { return JSON.parse(c.slice(start, end + 1)) } catch {}
  }
  return null
}

// Geçti/kaldı kararı MODELİN beyanından değil puanlardan hesaplanır (kaynak: her ölçütün sert eşiği).
export function parseEvaluation(text, criteria) {
  const j = lastJsonBlock(text)
  if (!j || typeof j.scores !== 'object' || !j.scores) return null
  const scores = {}
  for (const c of criteria) {
    const v = Math.round(Number(j.scores[c.id]))
    if (!(v >= 1 && v <= 10)) return null   // eksik puan → geçersiz değerlendirme
    scores[c.id] = v
  }
  const SEV = new Set(['kritik', 'onemli', 'kucuk'])
  const findings = (Array.isArray(j.findings) ? j.findings : [])
    .filter(f => f && typeof f.text === 'string' && f.text.trim())
    .map(f => ({ severity: SEV.has(f.severity) ? f.severity : 'onemli', criterion: typeof f.criterion === 'string' ? f.criterion : '', text: f.text.trim().slice(0, 1200) }))
    .slice(0, 40)
  const failing = criteria.filter(c => scores[c.id] < c.threshold).map(c => c.id)
  return {
    scores, findings, failing, pass: failing.length === 0,
    summary: typeof j.summary === 'string' ? j.summary.trim().slice(0, 1500) : '',
    scoreLine: criteria.map(c => `${c.name} ${scores[c.id]}/${c.threshold}`).join(' · '),
  }
}

export function qaMarkdown({ round, ev, criteria, url, narrative = '' }) {
  const SEV_TR = { kritik: 'Kritik', onemli: 'Önemli', kucuk: 'Küçük' }
  const rows = criteria.map(c => `| ${c.name} | ${ev.scores[c.id]} | ${c.threshold} | ${ev.scores[c.id] >= c.threshold ? 'geçti' : '**KALDI**'} |`).join('\n')
  const order = { kritik: 0, onemli: 1, kucuk: 2 }
  const fs = [...ev.findings].sort((a, b) => order[a.severity] - order[b.severity])
  return `# Değerlendirme — tur ${round}

Sonuç: ${ev.pass ? 'GEÇTİ' : 'BAŞARISIZ'} · uygulama: ${url}

| Ölçüt | Puan | Eşik | Durum |
|---|---|---|---|
${rows}

## Özet
${ev.summary || '-'}

## Bulgular
${fs.length ? fs.map(f => `- **${SEV_TR[f.severity]}**${f.criterion ? ` [${f.criterion}]` : ''}: ${f.text}`).join('\n') : '- (yok)'}
${narrative ? `\n## Değerlendiricinin notları\n${narrative.slice(0, 6000)}\n` : ''}`
}
