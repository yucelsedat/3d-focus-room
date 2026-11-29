# Aşama 7 — MultiAgent v2: görev başına worktree + paralel dalga + diff'li review

- **Tarih:** 2026-11-29 · **Branch:** `multiagent-sistem-iyileştirme`
- **Kanıt:** `data/bench/ma-{par,seq}-r*-team-todo-*.json`, `scripts/verify-ma-parallel.mjs`,
  `scripts/verify-crew.mjs`
- **Kapsam:** SESSION-YOL-HARITASI.md Aşama 7 madde 1 (görev başına worktree, bağımsız
  görevler paralel) ve madde 2 (diff tabanlı review). Madde 3-4 bu aşamada yok.

## Ne değişti

| Parça | Dosya | Davranış |
|---|---|---|
| Görev grafiği | `server/maGraph.js` (saf) | Manifest görevi `{id, text, dependsOn, owns}` taşır. `dependsOn` vermeyen (eski) manifest **tam sıralı** kalır. Döngü → sıralıya düşer. |
| Dalga seçimi | `pickWave` | Bağımlılığı bitmiş görevler; aynı rolden ikisi, ortak `owns` dosyası olan ikisi aynı dalgaya girmez; çakışma çözümü bekleyen görev yalnız koşar. Tavan `MA_MAX_PARALLEL=2`. |
| Git izolasyonu | `server/maGit.js` | Oda klasörü (ignore'lu) kendi deposunu alır, `focusroom.managed=true` damgası. **Kullanıcının kendi deposuna dokunulmaz** → sıralı mod. Worktree'ler `room-projects/.worktrees/<oda>/` altında (proje dışı). `.recall`, `node_modules` vb. commit dışı. |
| Merge | `_runTaskInWorktree` | Görev bitince worktree commit → trunk'taki dış değişiklikler kayda geçer → `--no-ff` merge (kilitli, tek tek). Çakışmada `merge --abort`; sonraki turda trunk worktree'ye birleştirilir, worker **yalnız çakışma işaretlerini** çözer (görevi baştan yapmaz). İşaret kalırsa trunk'a girmez. |
| Bağımlılık kurulumu | `installDeps` | Merge `package.json`/lockfile getirdiyse **sistem** trunk'ta `npm install/ci` yapar (worker değil). Worktree'ler trunk'ın `node_modules`'ünü symlink'ler. |
| Diff'li review | `_reviewDiff` | Reviewer'a koşu tabanından `git diff --stat` + patch (≤60KB; aşarsa yalnız stat). Lockfile/min/map patch dışı. |
| UI | `MultiAgentTile.jsx`, `crew.js` | Birden çok aktif görev; paralel worker olayları `maRole` taşır → doğru masaya; `ma_task_conflict` → rol "bekliyor". |
| Mimar formatı | `/architect` user prompt | Paralel format eki koda gömülü (profil `.claude/` gitignore'da). Eski string format da kabul. |

Repolardan alınan desenler: **enciyo/AgentOfficeHQ** (worktree + `--no-ff` merge +
`merge --abort`, kimlikten bağımsız commit), **arxdsilva/agent-office**
PARALLEL_WORK.md (disjoint sahiplik, paylaşılan config/install yalnız lider/sistemde),
**hr1d0y/isometric-agent-office** (görev öncesi anlık görüntü). Kod kopyalanmadı.

## Ölçüm düzeneği

- Senaryo `team-todo` (Express todo API + statik frontend + `node test.js`).
- Mimar bir kez koştu (duman testi `ma-par-r1`), manifest kaydedildi; dört ölçüm kolu
  **aynı manifest**i `--manifest` ile aldı (mimar varyansı karşılaştırmaya girmez).
- Sıra P S S P, her kolda bench sunucusu `FOCUS_ROOM_MA_PARALLEL` ile yeniden başlatıldı
  (5011 portu, ayrı `USAGE_FILE`, `prisma/dev.db` kopyası).
- Manifest grafiği: `BE-01 (iskelet+API) ─► BE-02 (test)`, `FE-01 (arayüz)` bağımsız.
- Kalite: `checkTodoApi` (POST/GET/PUT/DELETE, silinen 404) + `public/index.html`, `public/app.js`.
- Token = recall.usage (döngünün kendisi; mimar dahil değil).

## Sonuçlar

| Kol | Süre | İterasyon | Döngü token | Output | Kota (%) | Kalite | Çakışma |
|---|---:|---:|---:|---:|---:|---|---:|
| ma-par-r2 | 102 sn | 3 | 273.6K | 21.0K | 0.0134 | ✅ | 0 |
| ma-seq-r1 | 156 sn | 5 | 492.3K | 20.8K | 0.0167 | ✅ | 0 |
| ma-seq-r2 | 108 sn | 4 | 306.9K | 17.9K | 0.0131 | ✅ | 0 |
| ma-par-r3 | 86 sn | 3 | 324.8K | 15.0K | 0.0136 | ✅ | 0 |
| *(duman) ma-par-r1* | *122 sn\** | *3* | *316.4K* | *15.8K* | *0.0212\** | *✅* | *0* |

\* duman koşusu mimarı da içerir ve kurulum düzeltmesinden önceki koddur; ortalamaya katılmadı.

**Ortalama (n=2/kol):** paralel 94 sn · 299K · kota 0.0135 — sıralı 132 sn · 400K · kota 0.0149.

## Okuma

1. **Süre −%29, iterasyon 4-5 → 3.** FE-01, BE-01 ile aynı dalgada koştu; sıralı kolda ayrı tur.
2. **Token: paralel daha pahalı DEĞİL.** Fark ağırlıkla `ma-seq-r1`'deki bir kurtarma
   turundan (RC-5: doğrulayıcı "eksik" dedi → orkestratör + ek worker). Kurtarmasız sıralı
   kol (`seq-r2` 307K) paralelle (299K ort.) aynı bantta. Kota puanında fark ±%10 içinde.
   **Sonuç: paralellik zaman kazandırır, token'ı değiştirmez** — beklenen buydu (aynı iş, aynı tur sayısı).
3. **Çakışma gerçek koşuda hiç tetiklenmedi** (mimar disjoint `owns` verdi). Çakışma →
   worktree'de çözüm yolu yalnız `verify-ma-parallel.mjs`'te gerçek git ile sınandı;
   canlı model ile sınanmadı.
4. **Duman testinde bulunan hata (düzeltildi):** paralel worker'a "paket kurma" denince
   iskelet görevi yalnız `package.json` yazdı, trunk'ta `node_modules` yoktu. Çözüm:
   kurulumu sistem yapar (merge sonrası / dalga öncesi). Ölçüm kolları düzeltilmiş kodla.
5. Diff'li review her iki kolda da açıktı — ayrı A/B yapılmadı; etkisi bu tabloda ayrışmaz.

## Sınırlar / sonraki adım

- n=2/kol, varyans bilinen ±%20-50 bandında; süre kazancı tutarlı (her paralel kol < her sıralı kol), token farkı anlamlı değil.
- Dalga modeli: dalgadaki en uzun görev bitene kadar boşalan slot beklemede kalır
  (havuz modeli daha verimli olurdu; recall/abort semantiği için bilinçli tercih).
- Aynı rolün iki bağımsız görevi paralel koşmaz (rol = tek oturum anahtarı).
- Diff'li review'un token etkisi için ayrı A/B (review turunun cacheRead'i) — ölçülmedi.
