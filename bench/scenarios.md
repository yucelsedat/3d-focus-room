# Bench Senaryoları (Faz 1 — İş 1.3)

Amaç: **aynı fikri** optimizasyon öncesi/sonrası koşup farkı tabloya dökmek.
Her senaryo deterministiktir (aynı fikir metni, aynı ayarlar) — fazlar arası fark
ölçüm gürültüsü değil gerçek olsun. Tanımlar `scripts/bench.mjs` içindeki
`SCENARIOS` sabitiyle birebir aynıdır; birini değiştirirsen ikisini de güncelle.

Koşum:

```bash
node scripts/bench.mjs --scenario <ad> --label <etiket>   # ör. --label baseline
```

Script `__bench__` adlı izole bir oda kurar/aktive eder, odanın proje klasörünü
sıfırlar, koşu bitince tile'ı siler ve önceki aktif odayı geri getirir.
Sonuç: `data/bench/<label>-<senaryo>-<ts>.json`
(tile-tipi usage delta + processedTotal + recall{iterasyon, respawns, usage}).

> DİKKAT: gerçek API tüketir. Gün başına 1 baseline koşusu yeter.

## 1. `direct-cafe` — multiagent (direct routing)

- **Fikir:** `tek sayfa HTML cafe sitesi, şık`
- **Beklenen routing:** `classifyIdeaScale` → `direct` (mimar atlanır, tek rol +
  1 görev, review atlanır, 1 haiku verify).
- **Ne ölçer:** multiagent fast-path'in taban maliyeti; Faz 2 prefix
  sabitlemenin worker spawn'ına etkisi.

## 2. `roomsession-crud` — roomsession (LoopFlow)

- **Hedef:** `Express + SQLite todo API: GET /todos, POST /todos, PUT /todos/:id,
  DELETE /todos/:id endpointleri çalışıyor; package.json ve server.js mevcut;
  sunucu hatasız başlıyor.`
- **maxIterations:** 6
- **Ne ölçer:** kalıcı oturumlu iş turu + haiku verify döngüsünün tur-tur
  cacheRead birikimi; respawn sayısı (Faz 3'ün hedefi).

## 3. `roomchat-3turn` — roomchat (3 turluk sohbet)

- **Prompt dizisi (sabit, sırayla):**
  1. `Bu odada hangi içerikler var? Kısaca listele.`
  2. `Bu içeriklerden en önemli 3 temayı çıkar ve her birini bir cümleyle açıkla.`
  3. `Bu üç temayı tek bir cümlede birleştirerek özetle.`
- **Ne ölçer:** kalıcı sohbet oturumunda tur-başı artan maliyet (cache sıcaklığı);
  Faz 2'de `--exclude-dynamic-system-prompt-sections` etkisi.
- **Not:** `__bench__` odası boş olduğundan cevaplar "içerik yok" der — sorun
  değil; ölçülen şey içerik değil transport maliyeti.

## Okuma kılavuzu

- `usageDelta.<tile>.processedTotal` — oturum penceresini tüketen asıl büyüklük
  (input + cacheWrite + cacheRead + output).
- `recall.respawns` — koşu içinde `--resume` ile kaç kez süreç yeniden doğdu.
- Tur-tur birikim için sunucu logunda `[turn-usage]` satırlarını grep'le:
  `grep turn-usage <sunucu-log>` → `cr=` sütununun büyüme eğrisi.
- Fazlar arası karşılaştırma tablosu: `bench/BASELINE.md` ("önce" sütunu).

## 5. `roomsession-chat-idlegap` — roomsession sohbet (Aşama 3 TTL A/B)

- **Mesajlar:** 3 küçük deterministik kodlama isteği (package.json yaz, index.js yaz,
  `npm start` çalıştır), turlar arası 360 sn.
- **Kollar:** sunucu `FOCUS_ROOM_LOOP_TTL=5m` (varsayılan: `FORCE_PROMPT_CACHING_5M`) veya
  `FOCUS_ROOM_LOOP_TTL=1h` (`CLAUDE_CODE_PROMPT_CACHE_TTL=1h`). Kod aynı, fark yalnız env.
- **Ne ölçer:** 5 dk'yı aşan boşluktan sonra 2./3. turun soğuk mu (prefix yeniden yazılır)
  sıcak mı (okunur) olduğu; `coldTurns`, `cw5m`/`cw1h`, `quotaPoints`. Süreç 15 dk idle
  sınırı sayesinde canlı kalır, yani fark respawn'dan değil TTL'den gelir.

## 6. VS Code paritesi (Aşama 10) — `roomsession-api-plus-chat`, `roomsession-chat3`

Tile **sohbet** kolları: hedef/mesajlar `chatPromptsFrom` ile başka senaryodan alınır
(api-plus hedefi tek mesaj; chat-idlegap'in 3 mesajı boşluksuz). Karşı kol
`scripts/parity-vscode.mjs` aynı mesajları kullanıcının tam ayarlarıyla çalışan düz
`claude` sürecine verir. Kalite: `--check-only <dir> --plus` / `--chat3`. Sonuç: `bench/ASAMA10.md`.

