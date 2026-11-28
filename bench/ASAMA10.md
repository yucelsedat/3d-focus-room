# Aşama 10 — VS Code paritesi: Oda Projesi tile'ı VS Code'dan pahalı mı?

Tarih: 2026-11-28 · Branch: `asama10-vscode-parite` · Ham veri: `data/bench/par-*.json`

## Soru

Kullanıcının asıl ihtiyacı şu: Oda Projesi tile'ında proje geliştirmek, aynı işi VS Code
eklentisinde yapmakla aynı maliyette olmalı. Önceki aşamalar tile'ı hep kendi eski hâliyle
kıyasladı, VS Code ile yan yana hiç ölçmedi.

## Düzenek

| Kol | Ne | Nasıl |
|---|---|---|
| **V** VS Code eşdeğeri | kullanıcının tam ayarları | `scripts/parity-vscode.mjs`: kalıcı stream-json `claude` süreci, varsayılan ayar kaynakları (56 skill, 4 eklenti, 7 MCP sunucusu, `~/.claude/CLAUDE.md`, `opus` + `effortLevel: high`). Focus Room'a özgü hiçbir bayrak yok. |
| **T** tile sohbet | Oda Projesi, döngü yok | hedef tek mesaj olarak verilir (`/api/roomsession/message`); VS Code'daki kullanım budur |
| **L** tile döngü | Oda Projesi LoopFlow | iş turu + Haiku verify (`roomsession-api-plus`) |

- Görevler (iki kol aynı metni `scripts/bench-scenarios.mjs`'ten okur):
  - **api-plus:** Express + SQLite todo API. Doğrulama, 404, filtre, sayfalama ve `npm test` ister.
  - **chat3:** 3 küçük sohbet turu (package.json → index.js → `npm start`), boşluksuz.
- Kalite deterministik kontrol edildi (`bench.mjs --check-only`). Model hiçbir kolda çağrılmadı.
- Koşular **dönüşümlü** yapıldı: V, T, L, V, T, … Tüm kollar aynı temiz env ile başladı: bu oturumdan sızan `CLAUDE*` değişkenleri silindi.
- Bilinçli farklar:
  - V kolu izinsiz çalışsın diye `--dangerously-skip-permissions` aldı. Dev sunucusunu öldürmesin diye bash-guard hook'u da eklendi; bu hook token harcamaz.
  - Gerçek eklentinin eklediği IDE bölümü ve IDE MCP aracı taklit edilmedi. Bu yüzden V kolu gerçek VS Code'dan **biraz ucuz** ölçülüyor, yani sonuç VS Code lehine muhafazakâr.
- Geçersiz koşular: 3. tur 16:27–16:29 arasında API hatasıyla kesildi (`is_error`, 0 token). Dört koşu atıldı, tur `r3b` olarak yeniden koşuldu. Script artık böyle koşuları `invalid` diye işaretliyor.

## Sonuç

Tablodaki değerler tahmini haftalık sayaç yüzdesi; `quotaPoints`, Opus ağırlıkları.

| Görev | Kol | n | q̄ | ± | Kalite | cache yazma | cache okuma | çıktı |
|---|---|---|---|---|---|---|---|---|
| api-plus | **V** VS Code | 3 | **0.0270** | 0.0020 | ✓✓✓ | 28.9K | 216K | 7.45K |
| api-plus | **T** tile sohbet | 3 | **0.0179** (−%34) | 0.0007 | ✓✓✓ | 13.3K | 93K | 5.97K |
| api-plus | **L** tile döngü | 3 | **0.0161** (−%40) | 0.0011 | ✓✓✓ | 24.7K* | 105K* | 5.99K* |
| chat3 | **V** VS Code | 3 | **0.0093** | 0.0001 | ✓✓✓ | 21.6K | 168K | 0.53K |
| chat3 | **T** tile sohbet | 4 | **0.0042** (−%55) | 0.0001 | ✓✓✓✓ | 7.6K | 100K | 0.47K |

\* L kolunun token'ları verify sürecini de içerir. Verify Haiku 5.5 ile çalıştığı için kotaya etkisi ~0.0001.

**Cevap:** Oda Projesi tile'ı aynı işi VS Code eşdeğerinden **%34-55 daha ucuza** yapıyor. Kalite tüm koşularda aynı.

## Fark nereden geliyor (api-plus, V − T = 0.0091)

| Kalem | V | T | Fark | Payı |
|---|---|---|---|---|
| cache yazma (÷3.2M) | 0.0090 | 0.0042 | 0.0049 | **%53** |
| çıktı (÷460K) | 0.0162 | 0.0130 | 0.0032 | **%35** |
| cache okuma (÷120M) | 0.0018 | 0.0008 | 0.0010 | %11 |

1. **Sabit yük** (cache yazma + okuma, farkın ~%64'ü): V kolunun her API isteği ~29K token bağlamla başlıyor, T kolununki ~16K. Aradaki ~13K token kullanıcı ortamının her istekte taşıdığı yük. Ayrıştırma ölçümü (2026-11-28, tek kelimelik istek, ilk isteğin bağlamı):

   | Yapılandırma | Bağlam | Skill | MCP |
   |---|---|---|---|
   | VS Code tam ayar | 28.9K | 56 | 7 sunucu |
   | VS Code, skill kapalı | 21.4K | 0 | 7 sunucu |
   | Tile, skill açık | 25.0K | 56 | context7 |
   | **Tile (şimdiki)** | **15.7K** | 0 | context7 |

   - **skill listesi ≈ 9.3K** (farkın ~%70'i). Skill gövdeleri değil, yalnız ad + açıklama listesi; gövde ancak skill çağrılınca yüklenir.
   - **fazladan MCP sunucuları ≈ 4K** (github, exa, tavily, blender, claude.ai bağlayıcıları ve talimatları).
   - Global CLAUDE.md bu farkın parçası **değil**: Oda Projesi tile'ı onu da yüklüyor (yalnız `--disable-slash-commands` kullanır, `--setting-sources` kullanmaz).

   Düzeltme: bu raporun ilk sürümü "istek başına 65K vs 34K, fark 31K" diyordu. O sayılar chat3'te **tur** başınaydı (tur ≈ 2 istek) ve CLAUDE.md'yi yanlışlıkla farka katıyordu.

   Bu yük ilk turda cache'e yazılıyor; o tur V'de 21-31K, T'de 7-14K. Sonraki her istekte de okunuyor. Tile bunu Aşama 3 diyetiyle (`--disable-slash-commands`, yalnız Context7 MCP) kesiyor.
2. **Efor** (farkın ~%35'i): kullanıcının `effortLevel: high` ayarı VS Code'a uygulanıyor. Tile `medium` kullanıyor. Çıktı +%25 (7.45K vs 5.97K) ve sayaçta en pahalı token türü bu. Bu görevde kalite farkı ölçülmedi, ama `high` daha zor işlerde fark yaratabilir. Bu kalite kararı, kullanıcıya bırakıldı.

Döngü (L) sohbetten (T) pahalı değil. Verify Haiku'da neredeyse bedava ve iş turu biraz daha az çıktı üretti. Bu fark varyans içinde (n=3).

## Ne anlama geliyor

- "VS Code'daki verimlilik" token fiyatından gelmiyor. Aynı CLI, aynı fiyat, aynı önbellek (1h TTL).
- Tile şu an VS Code'dan ucuz. VS Code'u birebir kopyalamak tile'ı **pahalılaştırırdı**: skill/eklenti yükü geri gelir ve efor `high` olur.
- Uzun VS Code oturumlarının pahalı olmasının sebebi bağlam büyümesi. Bu oturumun ortalama bağlamı ~366K'ydı ve her istek bunu okur. Aynı kural tile için de geçerli: uzun sohbetlerde maliyeti bağlam büyüklüğü belirler, ayar farkı değil.

## Açık kalanlar

- `high` ile `medium` eforun **zor görevde** kalite farkı ölçülmedi. api-plus her iki eforda da geçti; ayırt edici bir görev gerekir.
- Gerçek eklentinin IDE bölümü ölçülmedi. Bu yalnızca V'yi pahalılaştırır, sonucu değiştirmez.

## Karar: Oda Projesi'nde skill'ler yeniden açık (2026-11-28)

Skill'siz tile backend görevinde kaliteyi düşürmedi. Ama api-plus görevi skill'lerin devreye
gireceği bir iş değildi (UI/tasarım yok), yani skill'lerin değeri bu ölçümle sınanmadı.
Kullanıcı kararı: frontend-design, ui-ux-pro-max gibi skill'ler proje kalitesi için gerekli.

- Oda Projesi varsayılanı `skills: true` (Aşama 3'te `false` idi). Tile başlığındaki
  "✦ skill" anahtarıyla tile başına kapatılabilir. Değişim oturumu `--resume` ile yeniden
  başlatır, geçmiş korunur.
- Beklenen maliyet: skill listesi istek başına ~9.3K token → proje turu ~%15-20 pahalı
  (api-plus'ta ~0.018 → ~0.021). VS Code eşdeğeri 0.027; tile yine ucuz kalıyor (efor
  `medium` ve yalnız Context7 MCP sayesinde).
- Bu karardan sonraki roomsession bench sonuçları öncekilerle doğrudan kıyaslanamaz
  (skill listesi bağlamda).

Aynı çalışmada bulunan hata: ayar değişimiyle (efor, skill, izin modu) yeniden başlatılan
oturumda **ilk mesaj** "oturum süreci kapandı (kod 143)" ile düşüyordu. Eski sürecin geç gelen
`close` olayı yeni süreci ölü sayıyor, yeni süreç sahipsiz kalıyordu. Düzeltme: süreç olayları
yalnız o süreç hâlâ güncelse işlenir (`PersistentSession._spawn`). Canlı test: varsayılan →
efor low → skill kapalı, üç mesajın üçü de yanıt aldı, sahipsiz süreç kalmadı.

