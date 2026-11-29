# Aşama 11 / Aşama 0 — Hazır projede değişiklik: RoomProject tabanı

Tarih: 2026-11-29 · Branch: `agent-setups-degisiklik-turu` · Plan: `DEGISIKLIK-TURU-PLAN.md`
Ham veri: `data/bench/a11-rs-r{1,2,3}-change-*.json`, loglar `data/bench/logs/asama11-*.log`

## Soru

Agent Setups'a "değişiklik turu" eklenecek. RoomProject'in kaldırılıp kaldırılmayacağına karar
vermek için önce şunu bilmek gerekiyor: bitmiş bir proje üzerinde küçük ve orta boy bir
değişiklik RoomProject sohbetinde bugün ne tutuyor? Bu rapor sonraki karşılaştırmanın (Aşama 4)
"önce" sütunu.

## Düzenek

- **Proje:** `bench/fixtures/change-seed/` — bağımlılıksız Pomodoro sayacı (6 dosya, 5 test). Koşu
  başında `__bench__` odasına kopyalanıp commit'lenir. `formatTime`'da bilinçli bir sınır hatası
  var (10. saniyede `10:010`).
- **Kol:** RoomProject sohbeti; her istek tek mesaj. Ayarlar varsayılan: **Opus 5.5**, efor
  normal, bypass. Oda ortamı en yalın hâli: kısa CLAUDE.md, MCP yok, skill yok.
- **Senaryolar:** `bench/scenarios.md` §7. Kalite deterministik kontrolle ölçüldü: modül içe
  aktarma, dosya içeriği ve regresyon için `npm test`. Kontrolcü önce sınandı: ham seed'de
  kalıyor, elle çözülmüş kopyada geçiyor, bozulan testi yakalıyor.
- **İzolasyon:** ayrı port (5099) ve ayrı `USAGE_FILE`. Oturumdan sızan `CLAUDE*` env'leri
  silindi. Veritabanı ve `__bench__` odası dev sunucusuyla paylaşıldı.
- **Sıra:** r1 düz sırayla, r2 ters sırayla, r3 karışık sırayla koşuldu. Koşular sıralı, paralel değil.

## Sonuç

`q` = tahmini haftalık sayaç yüzdesi (`quotaPoints`, Opus ağırlıkları); n=3, ortalama ± std.

| Senaryo | q̄ | ± | Kalite | Süre | cache yazma | cache okuma | çıktı | araç turu | değişen dosya |
|---|---|---|---|---|---|---|---|---|---|
| `change-text` (metin + renk) | **0.0044** | 0.0002 | ✓✓✓ | 18 sn | 5.6K | 51K | 1.0K | 4 | 3 |
| `change-bugfix` (hata bildirimi) | **0.0040** | 0.0003 | ✓✓✓ | 15 sn | 5.5K | 51K | 0.8K | 4 | 2 |
| `change-button` (buton + mantık + test) | **0.0078** | 0.0003 | ✓✓✓ | 30 sn | 8.3K | 62K | 2.2K | 4.3 | 4 |
| `change-feature` (localStorage geçmişi) | **0.0108** | 0.0004 | ✓✓✓ | 35 sn | 9.3K | 39K | 3.5K | 3 | 5 |
| `change-seq3` (text → button → bugfix) | **0.0130** | 0.0007 | ✓✓✓ | 53 sn | 11.4K | 160K | 3.7K | 10 | 5 |

**Cevap:** RoomProject küçük bir değişikliği haftalık kotanın **~%0.004–0.008**'iyle, orta
boy bir özelliği **~%0.011**'iyle yapıyor. Hepsi 15–35 saniyede bitti; 15 koşunun 15'i kaliteyi
geçti. Bir değişiklik turunun hedefi bu sayılara yaklaşmak.

## Gözlemler

1. **Sıcak oturum avantajı ölçüldü: −%20.** Aynı üç değişiklik ayrı oturumlarda toplam
   0.0162 tutuyor (0.0044 + 0.0078 + 0.0040), tek oturumda arka arkaya 0.0130. Kazanç cache
   yazmadan geliyor: 2. ve 3. tur önbelleğe neredeyse hiç yeni prefix yazmıyor (seq3'te
   toplam 11.4K, ayrı koşuların toplamı 19.4K). Değişiklik turu her turda yeni bir süreç
   açarsa bu %20'yi baştan kaybediyor. Planın risk maddesi bu sayıyla doğrulandı.
2. **Maliyetin ~yarısı çıktı.** `change-text` örneğinde çıktı ~%50, cache yazma ~%40,
   cache okuma ~%10. Bu yüzden worker modeli (Opus mu Sonnet mi) sonucu doğrudan değiştirir.
3. **Ajan değişikliği küçük tuttu.** Bugfix'te 2 dosya değişti (`timer.js` ve regresyon
   testi), text'te 3. Hiçbir koşuda dosya baştan yazılmadı; tüm koşular 3–5 araç turunda
   bitti.
4. **Koşular arası önbellek paylaşılıyor.** Sistem prompt'u gibi ortak prefix 1 saatlik TTL
   ile önceki koşulardan sıcak kalıyor. Bu yüzden "ilk tur" maliyeti gerçek bir soğuk
   başlangıçtan biraz düşük ölçülüyor. Aşama 4'teki kol da aynı koşulda ölçüleceği için
   karşılaştırma adil kalır; mutlak sayılar ise hafif iyimser.

## Aşama 4 için sonuç

- **Model farkı karşılaştırmayı bozar.** RoomProject varsayılanı Opus, MultiAgent worker'ı
  Sonnet (`parseManifest` kelepçesi). Aşama 6'da Sonnet −%48/−%60 ölçülmüştü. Değişiklik
  turu yalnız model sayesinde ucuz görünebilir. Adil karşılaştırma için Aşama 4'e ek bir kol
  gerekiyor: **RoomProject + `--model sonnet`**, n=3, tahmini ~%0.04.
- **Gerçek çıta `change-seq3`.** Tek tek değişikliklerde değişiklik turu RoomProject'e
  yakın çıkabilir. Arka arkaya küçük düzeltmelerde ise soğuk spawn ve her turdaki Haiku
  doğrulaması farkı açar. Planın "direct turlarda oturumu sıcak tut" seçeneği Aşama 4'te
  bu senaryo üzerinden A/B edilmeli.

Toplam ölçüm maliyeti: 15 koşu, ~%0.12 haftalık kota (tahmin), ~12 dk.
