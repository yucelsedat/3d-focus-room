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

---

# Aşama 4 — Karşılaştırma: değişiklik turu mu, RoomProject mi?

Tarih: 2026-11-30 · Ham veri: `data/bench/a11-{rs,rss,cr}-r{1,2,3}-change-*.json`,
log `data/bench/logs/asama4-matrix.log`

## Soru

Agent Setups'taki değişiklik turu (CR), RoomProject'in yaptığı işi aynı kalitede ve kabul
edilebilir maliyetle yapıyor mu? Plandaki eşik: küçük düzeltmede RoomProject'in en fazla
1.5 katı maliyet ve aynı kalite.

## Düzenek

| Kol | Ne | Model |
|---|---|---|
| **RS-O** | RoomProject sohbeti, bugünkü varsayılan (Aşama 0 verisi + `change-settings`) | Opus 5.5 |
| **RS-S** | RoomProject sohbeti, `--model sonnet`. Model farkını ayırmak için | Sonnet 5.5 |
| **CR** | Agent Setups değişiklik turu: her istek bir tur, Başla, doğrulama | worker Sonnet, verify Haiku, planlayıcı Sonnet |

- Aynı seed, aynı istek metinleri (`CHANGE_REQUESTS`), aynı yalın oda ortamı (65 B CLAUDE.md, MCP ve
  skill yok). CR kolunda ek olarak iki rollü ekip var: `arayuz` ve `mantik`
  (`bench-scenarios.mjs` `ROUND_*`). Temel koşu "bitmiş" sayıldı.
- CR maliyetine her şey dahil: planlayıcı, worker'lar, inceleme, doğrulayıcı, kurtarma.
- Yeni senaryo `change-settings`: çok parçalı istek (ayarlar, mola modu, localStorage, test).
  Kapı bunu "team" sayar; planlayıcı iki role böler.
- n=3, sıralar dönüşümlü (CR/RS-S sırası her senaryoda değişti). İzole sunucu, 5099 portu.
- Kalite: deterministik kontrol, `bench.mjs --check-only … --change …`.

## Sonuç

`q` = tahmini haftalık sayaç yüzdesi (`quotaPoints`, aile ağırlıklı); n=3, ortalama ± std.
"×RS-O" ve "×RS-S" sütunları CR'nin ilgili kola oranı.

| Senaryo | RS-O (Opus) | RS-S (Sonnet) | **CR** | CR ×RS-O | CR ×RS-S | Kalite (O/S/CR) | Süre O / S / CR |
|---|---|---|---|---|---|---|---|
| `change-text` | 0.0044 ±0.0002 | 0.0024 ±0.0008 | **0.0030** ±0.0005 | 0.69 | 1.25 | 3/3 · 3/3 · 3/3 | 18 / 8 / 27 sn |
| `change-bugfix` | 0.0040 ±0.0003 | 0.0018 ±0.0002 | **0.0021** ±0.0000 | 0.54 | 1.17 | 3/3 · 3/3 · 3/3 | 15 / 8 / 19 sn |
| `change-button` | 0.0078 ±0.0003 | 0.0035 ±0.0001 | **0.0030** ±0.0000 | 0.38 | 0.86 | 3/3 · 3/3 · 3/3 | 30 / 15 / 25 sn |
| `change-feature` | 0.0108 ±0.0004 | 0.0051 ±0.0004 | **0.0042** ±0.0001 | 0.39 | 0.82 | 3/3 · 3/3 · 3/3 | 35 / 20 / 26 sn |
| `change-seq3` (3 küçük, arka arkaya) | 0.0130 ±0.0007 | 0.0055 ±0.0001 | **0.0089** ±0.0006 | 0.69 | **1.62** | 3/3 · 3/3 · 3/3 | 53 / 24 / 66 sn |
| `change-settings` (çok parçalı) | 0.0182 ±0.0010 | 0.0072 ±0.0010 | **0.0132** ±0.0005 | 0.73 | **1.83** | 3/3 · 3/3 · 3/3 | 63 / 27 / 69 sn |
| **Toplam (6 senaryo)** | **0.0582** | **0.0255** | **0.0344** | **0.59** | **1.35** | 18/18 · 18/18 · 18/18 | |

**Cevap, iki parçalı:**

1. **Bugünkü kullanıma göre (RS-O):** Değişiklik turu her senaryoda daha ucuz, ×0.38–0.73.
   Toplamda −%41, kalite aynı (54/54), süre benzer: biraz daha yavaş ama aynı mertebede.
   **Plandaki eşik her senaryoda geçildi.**
2. **Aynı model karşılaştırmasında (RS-S):** Tek, küçük ya da orta boy değişiklikte başa baş
   (×0.82–1.25). Arka arkaya küçük değişikliklerde (×1.62) ve çok parçalı istekte (×1.83)
   RoomProject belirgin şekilde ucuz ve yaklaşık 2–2.5 kat hızlı. Yani CR'nin RS-O'ya karşı
   avantajı yapısından değil, **ajanların Sonnet olmasından** geliyor. Yapının kendisi
   (soğuk spawn, ekip, inceleme, doğrulama) bu iki senaryoda +%60–80 ek yük getiriyor.

## Ek yük nereden geliyor?

1. **Turlar arası sıcak oturum yok (seq3).** CR'de üç turun toplamı, ayrı ayrı koşulan üç
   turun toplamıyla neredeyse aynı (0.0089 ve 0.0081). Her tur yeni süreç, yeni önbellek
   yazımı demek: cache yazma 29.7K, RS-S'te 8.3K. RS-S aynı oturumda %29 tasarruf ediyor
   (0.0055 ve 0.0077). Ayrıca worker'lar **5 dk TTL** ile yazıyor (`cw1h=0`, tüm CR
   koşularında), RoomProject 1 saat.
2. **Ekip turu yapısı (settings).** 0.0132'nin dağılımı: planlayıcı 0.0018 (%14), iki worker
   ~0.0083, inceleme 0.0030 (%23), doğrulayıcı 0.0001. RoomProject aynı işi tek oturumda,
   planlama ve inceleme yapmadan 0.0072'ye yaptı ve deterministik kontrol onun da işini
   doğru buldu. Bu boyuttaki bir istekte planlama ve inceleme kaliteyi ölçülebilir biçimde
   artırmadı.
3. **Doğrulayıcı (Haiku) neredeyse bedava:** tur başına ~0.0001. Kaldırmaya değmez.
4. **Kurtarma görevi hiç açılmadı** (18/18). Aşama 2'deki görevsiz üye düzeltmesinden sonra
   planlar ilk denemede tuttu.

## Diğer bulgular

- **Sahip seçimi zayıf.** Dosya adı anmayan istekler, örneğin "başlık ve ana renk", hep "en
  çok görevi olan" ajana (`mantik`) gitti. Kaliteyi bozmadı ama sezgisel kural yanlış rolü
  seçiyor. İyileştirme: isteği ajan açıklamalarıyla eşleştirmek ya da istekte geçen öğeleri
  planın `owns` dosyalarıyla karşılaştırmak.
- **Ölçülmeyenler:**
  - Opus'un daha zor işlerde getirebileceği kalite farkı. Buradaki görevlerin hepsi küçük;
    deterministik kontrol üç kolda da 18/18.
  - RoomProject'in değişiklik dışı kullanımı: koda soru sorma, dosya yükleme, plan izin modu.
    CR bir sohbet değil; "şu fonksiyon ne yapıyor?" gibi bir soru da tur açar.

Toplam ölçüm maliyeti (Aşama 4): 39 koşu + 1 pilot, ~%0.24 haftalık kota (tahmin), ~55 dk.

## Karar için öneri

Eşik geçildi, ama "RoomProject'i kaldır" kararı iki şeye bağlı:

- **RoomProject'in sohbet olarak kullanımı.** Soru-cevap, dosya yükleme ve plan modu CR'de
  yok. Bu kullanım sürüyorsa RoomProject'in yeri bu: değişiklik değil, sohbet.
- **Yapısal ek yük kapatılabilir.** İki ucuz deney ölçülmeye değer:
  (a) direct turlarda worker'a 1 saatlik TTL ve kısa süre sıcak oturum (`change-seq3` A/B);
  (b) planlayıcı tek bir ajana birden çok görev verdiğinde ekip turunu tek oturumda koşmak
  ya da incelemeyi yalnız çok rollü turlarda yapmak (`change-settings` A/B).

Önerilen sıra:
1. RoomProject'i şimdi R listesinden **gizleme**; önce (a) ve (b) ölçülsün.
2. Ölçüm seq3 ve settings'te CR'yi RS-S'in ~1.2 katına indirirse RoomProject sekmesi gizlenir;
   eski tile'lar çalışmaya devam eder.
3. Sohbet ihtiyacı devam ediyorsa RoomProject kalkmak yerine "sohbet" rolüne indirilir
   (LoopFlow'u kaldırarak), değişiklikler CR'den yapılır.

---

# Aşama 4b — Ek yükü kapatma deneyleri

Tarih: 2026-11-30 · Ham veri: `data/bench/a11-crx-*` (anahtarlar açık), `a11-crc-*` (kontrol),
log `data/bench/logs/exp-ab.log`

Aşama 4'te CR'nin RS-S'e göre pahalı kaldığı iki senaryo vardı. Her biri için bir anahtar
denendi; ikisi de varsayılan olarak kapalı:

- **(a) `FOCUS_ROOM_ROUND_WARM=1`:** direct tur worker'ı turlar arasında sıcak kalır. Ayrı
  oturum anahtarı kullanılır (`multiagent:<id>~warm:<rol>`), TTL abonelik varsayılanı olan
  1 saattir, oturum 4 turdan sonra tazelenir.
- **(b) `FOCUS_ROOM_ROUND_REVIEW=0`:** ekip turunda code-review atlanır.

Düzenek: x kolunda (anahtarlar açık) her senaryo n=3; kontrol kolunda (anahtarlar kapalı)
n=1 koşu, araya serpiştirildi. Kontrol, Aşama 4'ün 3 CR koşusuyla birleştirilip n=4 alındı.

| Senaryo | Kontrol (n=4) | **x** (n=3) | Δ | x ×RS-S | x ×RS-O | Kalite |
|---|---|---|---|---|---|---|
| `change-seq3` (a) | 0.0086 ±0.0008 | **0.0073** ±0.0007 | **−%15** | 1.33 (önce 1.62) | 0.56 | 3/3 |
| `change-settings` (b) | 0.0133 ±0.0004 | **0.0097** ±0.0001 | **−%27** | 1.34 (önce 1.83) | 0.53 | 3/3 |

- **(a) Sıcak oturum** kazancı **3. turda** belirgin ve tutarlı: bugfix 0.0012–0.0014,
  kontrolde 0.0021–0.0025. 2. turda (button) dağınık, 1. tur zaten soğuk. Toplam etki −%15,
  ama kontrolün yayılımı ±%9 olduğu için etki orta güvende. Cache yazmanın büyük kısmı
  artık Haiku doğrulayıcının 5 dk'lık yazımı (tur başına ~6K). Kotaya etkisi küçük.
- **(b) İncelemesiz ekip turu** kazancı net ve kararlı: −%27, std 0.0001. Bu boyutta (2 görev, 2 rol)
  inceleme kaliteye ölçülebilir katkı vermedi: deterministik kontrol 3/3, RS kolları da
  incelemesiz 18/18 geçmişti.
- **Kalan fark** (RS-S'in ×1.33–1.34'ü) yapısal: tur başına ayrı doğrulayıcı süreci, ajan
  profilinin sistem prompt'u ve ekip turunda iki ayrı worker spawn'ı. RoomProject bunların
  hiçbirini yapmıyor. Karşılığında CR'de tur kaydı, git'te Geri al ve bağımsız doğrulama var.

Ölçüm maliyeti: 8 koşu, ~%0.07 haftalık kota.

**Karar (kullanıcı, 2026-11-30):** iki davranış varsayılan oldu. Sıcak direct tur açık; inceleme
`auto`, yani yalnız ≥3 görev ya da ≥3 rollü ekip turunda yapılıyor. RoomProject sohbet rolüne
indirildi: yeni tile'da LoopFlow yok, değişiklikler Agent Setups'tan yapılıyor. Not: bundan sonraki
`bench.mjs --arm round` koşuları bu varsayılanlarla ölçer; Aşama 4 CR sayıları eski davranışındır.
