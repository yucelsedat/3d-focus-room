# Agent Setups — Değişiklik Turları Planı

Tarih: 2026-11-29 · Branch: `agent-setups-degisiklik-turu`

## Durum (2026-11-29)

| Aşama | Durum | Sonuç |
|---|---|---|
| 0 Ölçüm tabanı | ✅ | `bench/ASAMA11.md`: RoomProject (Opus) küçük değişiklik %0.004–0.008, orta %0.011; 15/15 kalite; sıcak oturum (seq3) −%20 |
| 1 Sunucu: tur modeli | ✅ | `server/maRounds.js` + `POST /api/roomenv/:id/change` (yalnız direct; team → 422). `verify:rounds` 12 kontrol, `verify-rounds-e2e.mjs` 17 kontrol (1 gerçek tur: bugfix, Sonnet worker + Haiku verify, q=0.0023–0.0026, met, kalite ✓) |
| 2 Artımlı planlayıcı | ✅ | `round-plan` (Sonnet, araçsız, tek atış). Kapı "team" → planlayıcı; tek görev çıkarsa direct. `verify:rounds` 22, e2e 21 kontrol. Gerçek ekip turu (`change-settings`): plan 2 rol (mantik → arayuz, bağımlılık doğru), kurtarma yok, inceleme var, met, kalite ✓; planlayıcı q=0.0013 + tur q=0.0109 (worker 0.0028+0.0054, inceleme 0.0026, verify 0.0001) |
| 3 Arayüz | ✅ | MultiAgent sütununda "Değişiklik iste" kutusu (direct tek tıkla koşar, ekip planı onayla başlar), bekleyen tur başlığı + Vazgeç, tur geçmişi + iki adımlı Geri al. Sunucu: `/rounds/:n/cancel`, `/rounds/:n/undo` (`maGit.restoreTree`: yeni commit, merge'li turda da çalışır; kirli ağaç / sonradan commit → 409). Önceki koşunun recall'u Başla'ya kadar korunur. `verify:rounds` 25, e2e 28 kontrol (--run: gerçek tur + Geri al); arayüz sahte durumlarla headless Chrome'da görsel doğrulandı |
| 4 Karşılaştırma | ✅ ölçüldü | `bench/ASAMA11.md` §Aşama 4: CR, RS-O'ya göre her senaryoda ucuz (×0.38–0.73, toplam −%41), kalite 54/54. RS-S'e göre tek değişiklikte başa baş (×0.82–1.25), seq3 ×1.62, settings ×1.83: ek yük soğuk spawn + 5 dk TTL + planlama/inceleme. Karar kullanıcının; öneri: önce 1 saatlik TTL / sıcak oturum ve tek rollü ekip turu A/B |
| 4b Ek yük deneyleri | ✅ | Sıcak direct tur seq3 −%15 (×1.33 RS-S), incelemesiz küçük ekip turu settings −%27 (×1.34); kalite 6/6. **Kullanıcı kararı (2026-11-30): ikisi varsayılan** — sıcak oturum açık (`FOCUS_ROOM_ROUND_WARM=0` kapatır), inceleme `auto` (≥3 görev ya da ≥3 rolde yapılır; `FOCUS_ROOM_ROUND_REVIEW=1|0` zorlar) |
| 5 RoomProject | ✅ | **Kullanıcı kararı: sohbete indirildi.** R'de "💬 RoomProject": açıklama soru/yükleme/plan modu sohbeti, değişiklikler için Agent Setups'a yönlendirir. Yeni tile'da LoopFlow yok; döngüsü olan eski tile'lar çalışır ve "Loop Ayarlarını Düzenle"de düzenlenebilir. Sunucu loop uçları (eski tile'lar + bench) duruyor. ProjectView/Blueprint metinleri Agent Setups'ı anıyor |

Aşama 2 gözlemleri:
- İlk gerçek koşuda iki hata çıktı ve düzeltildi: (1) "baştan yazma" filtresi meşru görevi düşürdü ("sayacı sıfırdan kur…") → yalnız proje düzeyine daraltıldı; (2) tur manifestinde yalnız görevli roller olduğu için kurtarma görevi HTML işini mantık ajanına verdi → görevsiz oda ajanları da manifestte (`withIdleMembers`). Planlayıcının ham çıktısı artık `rounds.json`'da (`plan.raw`).
- Ekip turunda inceleme tur maliyetinin ~%24'ü (0.0026 / 0.0109). Aşama 4'te RoomProject'in aynı istekteki maliyetiyle (`change-settings`) karşılaştırılacak.

Aşama 1 gözlemleri:
- Direct turda worker 5 dk TTL ile yazıyor (`cw5m`), RoomProject 1 saat. Arka arkaya turlarda önemli olabilir; Aşama 4'te bakılacak.
- Direct koşu 2 iterasyon sayıyor ama yalnız 1 worker + 1 verify spawn'ı var (1. iterasyonun doğrulaması "inceleme bekleniyor" ile spawn'sız geçiyor) — mevcut direct davranışı, ek maliyet yok.

## Amaç

MultiAgent koşusu bittikten sonra aynı odaya "şunu değiştir / şunu ekle" diyebilmek.
Küçük istek tek ajanla ucuz yoldan gitsin, büyük istek mevcut ekibe artımlı bir plan olarak
dağıtılsın. Sonunda ölçüp RoomProject tile'ının kalkıp kalkmayacağına karar verilsin.

Arka plan: bugün MultiAgent'ta ekip var ama sohbet yok (yeni istek = yeniden plan), RoomProject'te
sohbet var ama ekip yok. Claude Code ekosistemindeki örnekler (agent teams, claude-flow, Conductor,
Claude Squad) bunu "ekip geçici, konuşma kalıcı" diye çözüyor: takip isteği yönetici ajana gider,
o da mevcut kodu ve geçmişi bilerek küçük bir iş açar.

## Kavram: tur

- **Tur 0**, bugünkü onaylı plan (`env.plan`).
- **Tur N** bir değişiklik isteği. Kaydı: istek, boyut (direct / team), artımlı plan, başlangıç
  ve bitiş commit'i, sonuç, kullanım, görev özeti.
- Turlar proje klasöründe, ortam meta dosyasının yanında `rounds.json`'da tutulur.
- Ortam yeniden onaylanıp temel plan değişirse turlar arşivlenir, sayaç sıfırlanır
  (bugünkü `resetMaRun` davranışı korunur).

## Aşama 0 — Ölçüm tabanı (ürün kodu yok)

RoomProject'te küçük değişikliğin bugünkü maliyeti; Aşama 4'teki karşılaştırmanın ölçütü.

- Hazır küçük bir proje (`bench/fixtures/change-seed/`, Pomodoro sayacı, bağımlılıksız,
  `npm test` ile) üzerine değişiklik senaryoları:
  - `change-text` — başlık metni + ana renk
  - `change-button` — davranışlı yeni buton (+5 dk) ve testi
  - `change-bugfix` — kullanıcı diliyle bildirilen sınır hatası (10. saniye)
  - `change-feature` — orta boy özellik (bugün tamamlanan pomodoro sayısı, localStorage)
  - `change-seq3` — text → button → bugfix aynı oturumda arka arkaya (sıcak oturum avantajı)
- Kalite deterministik (`bench.mjs --check-only <klasör> --change <senaryo>`): Node ile modül
  içe aktarma + dosya içeriği + `npm test` (regresyon).
- Kol: RoomProject sohbeti, varsayılan ayarlar. n=3, dönüşümlü sıra. Rapor: `bench/ASAMA11.md`.

## Aşama 1 — Sunucu: tur modeli

- `POST /api/roomenv/:id/change { request }`. Koşu çalışıyorsa 409; proje ortamı kapısı geçerli.
- Boyut kapısı: önce deterministik `classifyChangeScale` (kısa + karmaşıklık anahtar kelimesi yok →
  direct); kararsızsa Aşama 2 planlayıcısı. Mevcut `classifyIdeaScale` kullanılamaz ("oyun",
  "react" geçen her istek team'e düşer).
- Direct tur: tek görevlik sentetik manifest. Görev ilgili dosyaların sahibi ajana, yoksa
  generalist'e. Hedef: isteğe özgü kriter + "build/smoke/test varsa hâlâ 0 ile çıkıyor".
  İnceleme yok.
- `loop/start`: `settings.round` varsa manifest turdan; planKey/`resetMaRun` yolu tetiklenmez.
  Önceki recall tur kaydına özetlenip sıfırlanır (geçmiş kaybolmaz).
- Git: tur başında `maGit.snapshot` → başlangıç commit'i; bitişte bitiş commit'i. Ekip turunda
  incelemenin tabanı (`rec.baseCommit`) turun başlangıç commit'i: inceleme yalnız tur diff'ine bakar.
- Ajan prompt'u: son 3 turun isteği + değişen dosyalar, kısa "önceki turlar" bloğu.

## Aşama 2 — Artımlı planlayıcı

- `RoomEnv.buildChangePrompt`: mevcut plan + tur geçmişi özeti + `projectSnapshot` +
  son turun `git diff --stat`'ı + istek. Tek atış, araçsız, Sonnet, nötr cwd (`propose` yolu).
- Çıktı `{ scale, goal, tasks }`; yalnız mevcut ajanlar. Yeni rol gerekirse
  `needsReassess: true` + gerekçe → arayüz "Yeniden değerlendir"e yönlendirir.
- Kurallar: en fazla 4 görev, `owns` zorunlu, "baştan yaz" görevi yasak. `normalizePlan` yeniden kullanılır.

## Aşama 3 — Arayüz (MultiAgent sütunu)

- Koşu `met`/`maxed`/`stopped`/`error` ile bitince "Değişiklik iste" kutusu.
- Direct: tek satır plan + **Uygula** (tek tık). Team: görev listesi + **Onayla ve Başla**.
- Tur geçmişi: `Tur 2 · "buton ekle" · ✓ · ~12k`.
- **Geri al**: yalnız son tur, yalnız çalışma ağacı temizse; turun başlangıç commit'ine döner.
- 3D ekip sahnesi değişmez (aynı SSE olayları).

## Aşama 4 — Karşılaştırma ve karar

- Aşama 0 senaryoları değişiklik turlarıyla n=3 tekrar.
- Karar tablosu: maliyet / süre / kalite, RoomProject'e göre. Eşik kullanıcının; öneri:
  küçük düzeltmede ≤1.5× maliyet ve kalite aynı. Model farkı (RoomProject varsayılanı Opus,
  MultiAgent worker'ı Sonnet) raporda ayrıca gösterilir.
- Olumluysa ayrı branch: RoomProject sekmesi R listesinden gizlenir (mevcut tile'lar çalışır),
  ProjectView/Blueprint metinleri güncellenir, LoopFlow kalkar.

## Riskler

- Arka arkaya küçük düzeltmeler: her tur soğuk spawn; RoomProject'in sıcak oturumu avantajlı
  olabilir (`change-seq3` bunu ölçer). Gerekirse direct turlarda oturum kısa süre sıcak tutulur —
  "stateless epoch" kararına bilinçli istisna, ölçümle.
- Her turda Haiku doğrulaması: direct turda gerekli mi, Aşama 4'te ölçülür.

## Açık kararlar

1. Direct turda doğrulayıcı — öneri: varsayılan açık, Aşama 4'te ölçülüp gerekirse kapatılır.
2. "Geri al" bu kapsamda — öneri: evet.
