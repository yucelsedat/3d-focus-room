// Bench senaryoları — scripts/bench.mjs (tile kolları) ve scripts/parity-vscode.mjs
// (Aşama 10: VS Code eşdeğeri kol) aynı hedef metnini buradan okur; iki kol harfi
// harfine aynı görevi alır. Belgeleme: bench/scenarios.md.

// ── Senaryolar (bench/scenarios.md ile birebir aynı — orada belgelenir) ───────
export const SCENARIOS = {
  'direct-cafe': {
    tileType: 'multiagent',
    idea: 'tek sayfa HTML cafe sitesi, şık',
    note: 'multiagent tile — routing "direct"e düşmeli (mimar atlanır)',
  },
  // MultiAgent paralellik (worktree izolasyonu) A/B: aynı manifest, FOCUS_ROOM_MA_PARALLEL=1 vs 2.
  // Fikir bilinçli olarak bağımsız iki alana bölünebilir (backend API ↔ statik frontend).
  // Kalite: checkTodoApi (GET/POST/PUT/DELETE /todos) + public/index.html varlığı.
  'team-todo': {
    tileType: 'multiagent',
    idea: 'Express backend ile todo uygulaması: server.js içinde GET /todos, POST /todos, PUT /todos/:id, DELETE /todos/:id (veri bellekte; PORT env değişkenine uy, varsayılan 3000) ve public/ klasöründe todo listesini gösteren, ekleyen ve silen vanilla JS arayüz (index.html + app.js + style.css, Express static ile sunulur). node test.js API uçlarını sınasın.',
    note: 'multiagent tile — team yolu (mimar), paralel dalga ölçümü',
  },
  'roomsession-crud': {
    tileType: 'roomsession',
    goal: 'Express + SQLite todo API: GET /todos, POST /todos, PUT /todos/:id, DELETE /todos/:id endpointleri çalışıyor; package.json ve server.js mevcut; sunucu hatasız başlıyor.',
    maxIterations: 6,
    note: 'roomsession LoopFlow — iş turu kalıcı oturum + haiku verify',
  },
  'roomchat-3turn': {
    tileType: 'roomchat',
    prompts: [
      'Bu odada hangi içerikler var? Kısaca listele.',
      'Bu içeriklerden en önemli 3 temayı çıkar ve her birini bir cümleyle açıkla.',
      'Bu üç temayı tek bir cümlede birleştirerek özetle.',
    ],
    note: 'roomchat — 3 turluk sabit sohbet, kalıcı oturumun cache davranışı',
  },
  // Faz 3 İş 3.1 ölçümü: turlar arası 6 dk bekleme — 5m TTL olsaydı cache düşerdi;
  // 1H TTL + uzun idle ile 2./3. turun cacheWrite'ı düşük kalmalı (cache-hit kanıtı).
  'roomchat-idlegap': {
    tileType: 'roomchat',
    gapSec: 360,
    prompts: [
      'Bu odada hangi içerikler var? Kısaca listele.',
      'Bu içeriklerden en önemli 3 temayı çıkar ve her birini bir cümleyle açıkla.',
      'Bu üç temayı tek bir cümlede birleştirerek özetle.',
    ],
    note: 'roomchat — 3 tur, turlar arası 6 dk boşluk; 1H cache + uzun idle doğrulaması',
  },
  // Aşama 6: daha zor görev — model seçiminin kaliteye etkisini ölçmek için.
  // Deterministik kontrol: checkTodoApi + doğrulama/filtre/sayfalama + npm test.
  'roomsession-api-plus': {
    tileType: 'roomsession',
    goal: 'Express + SQLite todo API. Endpointler: GET /todos, POST /todos, PUT /todos/:id, DELETE /todos/:id. '
      + 'Kurallar: (1) POST ve PUT\'ta title boş/eksikse 400 ve {error} döner; (2) olmayan id için PUT/DELETE 404 döner; '
      + '(3) GET /todos?completed=true|false tamamlanma durumuna göre filtreler; (4) GET /todos?limit=N&offset=M sayfalar '
      + '(id artan sırada). Sunucu PORT ortam değişkenini kullanır. package.json\'da "npm test" node:test ile bu '
      + 'kuralların hepsini test eder ve geçer.',
    maxIterations: 6,
    note: 'roomsession LoopFlow — zor görev (doğrulama, filtre, sayfalama, testler); kalite deterministik',
  },
  // Aşama 5 ölçümü: aynı zor görev, ama özellik özellik ilerleme yönergesiyle →
  // döngü doğal olarak birden çok iterasyona yayılır (Anthropic "bir seferde bir
  // özellik" deseni). Kollar sunucu env'iyle: FOCUS_ROOM_LOOP_EPOCH=accumulate|fresh.
  'roomsession-features': {
    tileType: 'roomsession',
    goalFrom: 'roomsession-api-plus',
    subagents: 'Bu hedefi özellik özellik ilerlet. Sıra: (1) CRUD endpointleri, (2) title doğrulaması 400, '
      + '(3) olmayan id 404, (4) completed filtresi, (5) limit/offset sayfalama, (6) tüm kuralları test eden npm test. '
      + 'Her iterasyonda YALNIZCA sıradaki en fazla 2 özelliği bitir ve dur; sonraki özelliklere geçme.',
    maxIterations: 6,
    note: 'roomsession LoopFlow — çok iterasyonlu (2 özellik/iterasyon); epoch kolu FOCUS_ROOM_LOOP_EPOCH ile',
  },
  // Aşama 3 TTL A/B: Oda Projesi tile'ında SOHBET (loop değil), turlar arası 6 dk.
  // 5m TTL'de 2./3. tur prefix'i yeniden yazar (soğuk); 1h'de okur (sıcak). Süreç
  // PERSIST_IDLE_MS (15 dk) sayesinde canlı kalır → fark yalnız TTL'den gelir.
  // Kol seçimi sunucu env'iyle: FOCUS_ROOM_LOOP_TTL=5m|1h (bench etiketi kolu yazar).
  'roomsession-chat-idlegap': {
    tileType: 'roomsession',
    gapSec: 360,
    chatPrompts: [
      "Bu klasöre package.json yaz: name 'idlegap-demo', scripts.start 'node index.js'. Sadece dosyayı yaz, açıklama yapma.",
      "index.js yaz: konsola 'merhaba' yazdırsın. Sadece dosyayı yaz, açıklama yapma.",
      "npm start çalıştır ve çıktıyı tek satırla söyle.",
    ],
    note: 'roomsession sohbet — 3 tur, 6 dk boşluk; TTL kolu FOCUS_ROOM_LOOP_TTL ile',
  },
  // Aşama 10 VS Code paritesi. Tile SOHBET kolları: VS Code'daki gibi hedef tek mesajla
  // verilir (döngü/verify yok). Karşı kol scripts/parity-vscode.mjs aynı metni alır.
  'roomsession-api-plus-chat': {
    tileType: 'roomsession',
    gapSec: 0,
    chatPromptsFrom: 'roomsession-api-plus',
    note: 'roomsession sohbet — api-plus hedefi tek mesaj; VS Code kolu ile birebir aynı görev',
  },
  'roomsession-chat3': {
    tileType: 'roomsession',
    gapSec: 0,
    chatPromptsFrom: 'roomsession-chat-idlegap',
    note: 'roomsession sohbet — 3 küçük tur, boşluksuz; VS Code kolu ile birebir aynı',
  },
  // ── Aşama 11 (DEGISIKLIK-TURU-PLAN.md): hazır projeye değişiklik ──────────────
  // Proje klasörü bench/fixtures/change-seed ile tohumlanır (Pomodoro sayacı, 5 test,
  // formatTime'da bilinçli sınır hatası). Her mesaj kullanıcı dilinde; deterministik
  // kontrol için gereken asgari sözleşme (id, fonksiyon adı) mesajın içinde.
  // Kalite: checkChange (bench.mjs) — değişiklik kriterleri + npm test (regresyon).
  // Aşama 4'te aynı `changes` metinleri değişiklik turu koluna verilir.
  'change-text': {
    tileType: 'roomsession', seed: 'change-seed', gapSec: 0,
    changes: ['text'],
    note: 'roomsession sohbet — hazır projede küçük metin/stil değişikliği',
  },
  'change-button': {
    tileType: 'roomsession', seed: 'change-seed', gapSec: 0,
    changes: ['button'],
    note: 'roomsession sohbet — hazır projede davranışlı yeni buton + test',
  },
  'change-bugfix': {
    tileType: 'roomsession', seed: 'change-seed', gapSec: 0,
    changes: ['bugfix'],
    note: 'roomsession sohbet — kullanıcı diliyle bildirilen hata',
  },
  'change-feature': {
    tileType: 'roomsession', seed: 'change-seed', gapSec: 0,
    changes: ['feature'],
    note: 'roomsession sohbet — orta boy özellik (localStorage geçmişi + sayaç)',
  },
  // Ekip ölçekli değişiklik (Aşama 2): çok parçalı istek → kapı "team" → artımlı planlayıcı.
  'change-settings': {
    tileType: 'roomsession', seed: 'change-seed', gapSec: 0,
    changes: ['settings'],
    note: 'roomsession sohbet — çok parçalı istek (ayarlar + mola modu + kalıcılık + test)',
  },
  'change-seq3': {
    tileType: 'roomsession', seed: 'change-seed', gapSec: 0,
    changes: ['text', 'button', 'bugfix'],
    note: 'roomsession sohbet — 3 küçük değişiklik aynı oturumda arka arkaya',
  },
}

// Değişiklik istekleri — change-* senaryolarının mesajları ve kontrol anahtarları.
export const CHANGE_REQUESTS = {
  text: "Başlıkta 'Pomodoro' yerine 'Odak Sayacı' yazsın ve sayfanın ana rengi #2f6f4f olsun.",
  button: "Sayaca '+5 dk' butonu ekle (id'si add5 olsun): tıklayınca kalan süreye 5 dakika eklesin. "
    + "Mantığı timer.js'e addMinutes(state, minutes) olarak yaz (diğer fonksiyonlar gibi yeni durum döndürsün) ve testini ekle.",
  bugfix: "Sayaç bazen tuhaf görünüyor: 10:10 olması gereken yerde '10:010' yazıyor. Düzeltir misin?",
  feature: "Tamamlanan pomodoroları kaydet: süre 0'a inince localStorage'daki 'pomodoro-history' anahtarına "
    + "(ISO tarih dizgilerinden oluşan bir dizi) bir kayıt eklensin ve sayfanın altında id'si today-count olan alanda "
    + "bugün tamamlanan pomodoro sayısı görünsün. Saf mantığı history.js'e addSession(history, date) ve "
    + "countToday(history, now) olarak yaz (addSession yeni dizi döndürsün) ve testlerini ekle.",
  settings: "Ayarlar ekle. Kullanıcı odak süresini (id'si focus-minutes olan sayı alanı, varsayılan 25) ve mola süresini "
    + "(id'si break-minutes, varsayılan 5) değiştirebilsin. Ayarlar localStorage'da 'pomodoro-settings' anahtarında saklansın. "
    + "Odak süresi bitince sayaç kendiliğinden mola moduna geçsin, mola bitince yeniden odak moduna dönsün. "
    + "Sayfada id'si mode olan alanda o anki mod ('Odak' ya da 'Mola') yazsın. "
    + "Mod geçiş mantığını timer.js'te nextMode(mode) olarak yaz ('focus' → 'break' → 'focus') ve testlerini ekle.",
}

// Bir senaryonun sohbet mesajları (chatPromptsFrom: başka senaryonun goal'ü ya da chatPrompts'u).
export function chatPromptsOf(name) {
  const sc = SCENARIOS[name]
  if (!sc) return null
  if (sc.chatPrompts) return sc.chatPrompts
  if (sc.changes) return sc.changes.map(k => CHANGE_REQUESTS[k])
  const src = SCENARIOS[sc.chatPromptsFrom]
  if (!src) return null
  return src.chatPrompts || [src.goal]
}

// ── Değişiklik turu kolu (Aşama 4) ve verify-rounds-e2e için ortak oda ortamı ──
// İki rollü ekip: arayüz (html/css/app.js) ve mantık (timer.js + testler, 2 görev →
// "en çok görevli"). Seed (change-seed) bu planla "kurulmuş" sayılır.
const agentMd = (name, desc, body) => `---\nname: ${name}\ndescription: ${desc}\nmodel: sonnet\n---\n${body}\n`
export const ROUND_AGENTS = [
  { name: 'arayuz', content: agentMd('arayuz', 'Pomodoro sayacının arayüzü: index.html, style.css, app.js (DOM)', 'Sen bu küçük web projesinin arayüz geliştiricisisin. Vanilla JS, bağımlılık yok. DOM bağlantıları app.js\'te; mantığı timer.js\'ten içe aktar. Değişiklikleri hedefli Edit\'le yap.') },
  { name: 'mantik', content: agentMd('mantik', 'Sayaç mantığı ve testleri: timer.js, test/', 'Sen bu projenin mantık geliştiricisisin. timer.js saf ve değişmez (her fonksiyon yeni durum döner); her değişikliğe node:test ile test yaz, npm test yeşil kalsın. Değişiklikleri hedefli Edit\'le yap.') },
]
export const ROUND_BASE_PLAN = {
  stack: ['vanilla-js'],
  goal: 'index.html, app.js, timer.js ve style.css mevcut; npm test 0 ile çıkıyor.',
  tasks: [
    { id: 'MAN-01', agent: 'mantik', text: 'Sayaç mantığı', dependsOn: [], owns: ['timer.js'] },
    { id: 'MAN-02', agent: 'mantik', text: 'Mantık testleri', dependsOn: ['MAN-01'], owns: ['test/timer.test.js'] },
    { id: 'ARA-01', agent: 'arayuz', text: 'Arayüz', dependsOn: ['MAN-01'], owns: ['index.html', 'style.css', 'app.js'] },
  ],
}

// server.js envManifest() anahtarının aynısı. env: RoomEnv.readEnv(dir).
export function roundEnvKey(env, createHash) {
  const modelOf = (c) => (/^model:\s*(\S+)/m.exec(/^---\r?\n([\s\S]*?)\r?\n---/.exec(c || '')?.[1] || '')?.[1] || 'sonnet').replace(/["']/g, '')
  const team = env.agents.map(a => ({ role: a.name, model: modelOf(a.content), n: env.plan.tasks.filter(t => t.agent === a.name).length })).filter(t => t.n)
  return createHash('sha1').update(JSON.stringify({ g: env.plan.goal, t: env.plan.tasks, a: team.map(t => [t.role, t.model]) })).digest('hex').slice(0, 16)
}

// Temel koşuyu "bitmiş" say: sunucunun yazacağı biçimde recall (tile içeriği ayrıca planKey ister).
export function fakeBaseRecall(mediaId) {
  return {
    mediaId: String(mediaId), goal: ROUND_BASE_PLAN.goal, iteration: 3, maxIterations: 6, status: 'met',
    lastCheck: { met: true, reason: 'seed: temel koşu', remaining: [] }, history: [], usage: { output: 1 },
    tasks: ROUND_BASE_PLAN.tasks.map(t => ({ id: t.id, role: t.agent, task: t.text, status: 'done' })),
  }
}
