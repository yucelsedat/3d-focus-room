# Graph Report - focus-room-main  (2026-11-28)

## Corpus Check
- 160 files · ~250,586 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 1437 nodes · 2457 edges · 44 communities detected
- Extraction: 79% EXTRACTED · 21% INFERRED · 0% AMBIGUOUS · INFERRED: 524 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Sunucu Çekirdeği ve Kota Defteri|Sunucu Çekirdeği ve Kota Defteri]]
- [[_COMMUNITY_Session Maliyet Raporları (Aşama 1-10)|Session Maliyet Raporları (Aşama 1-10)]]
- [[_COMMUNITY_Zengin Metin → Markdown Dönüşümü|Zengin Metin → Markdown Dönüşümü]]
- [[_COMMUNITY_Zaman Çizelgesi ve Takvim Modeli|Zaman Çizelgesi ve Takvim Modeli]]
- [[_COMMUNITY_Medya Tile'ları ve Kütüphane Formu|Medya Tile'ları ve Kütüphane Formu]]
- [[_COMMUNITY_Defter Blokları, İşaretler, Pano|Defter Blokları, İşaretler, Pano]]
- [[_COMMUNITY_Canvas Kartları ve Markdown Çizimi|Canvas Kartları ve Markdown Çizimi]]
- [[_COMMUNITY_Kütüphane İstemci API'si|Kütüphane İstemci API'si]]
- [[_COMMUNITY_Markdown Görünümü ve Kopyalama|Markdown Görünümü ve Kopyalama]]
- [[_COMMUNITY_Defter Ekranı ve GIF Kareleri|Defter Ekranı ve GIF Kareleri]]
- [[_COMMUNITY_Defter Düzeni ve ISO Haftalar|Defter Düzeni ve ISO Haftalar]]
- [[_COMMUNITY_KütüphaneDefter Planları|Kütüphane/Defter Planları]]
- [[_COMMUNITY_Ekler ve Pano Yapıştırma|Ekler ve Pano Yapıştırma]]
- [[_COMMUNITY_Blok Ayrıştırma ve Görsel Düzeni|Blok Ayrıştırma ve Görsel Düzeni]]
- [[_COMMUNITY_Kitaplık Rafı ve Kapaklar|Kitaplık Rafı ve Kapaklar]]
- [[_COMMUNITY_Tema ve El Yazısı Arayüzü|Tema ve El Yazısı Arayüzü]]
- [[_COMMUNITY_Bench ve VS Code Parite Betikleri|Bench ve VS Code Parite Betikleri]]
- [[_COMMUNITY_Oyuncu Hareketi ve Kapılar|Oyuncu Hareketi ve Kapılar]]
- [[_COMMUNITY_Çizim Vuruşları|Çizim Vuruşları]]
- [[_COMMUNITY_Kenar Durumları ve Güvenlik Kararları|Kenar Durumları ve Güvenlik Kararları]]
- [[_COMMUNITY_Tile Oluşturma Modalı ve Yapışkan Not|Tile Oluşturma Modalı ve Yapışkan Not]]
- [[_COMMUNITY_Efor Seviyeleri ve Seçici|Efor Seviyeleri ve Seçici]]
- [[_COMMUNITY_Markdown Düzenleme Kısayolları|Markdown Düzenleme Kısayolları]]
- [[_COMMUNITY_Dünya Seçimi Ekranı|Dünya Seçimi Ekranı]]
- [[_COMMUNITY_Oda Dokusu Çıkarma|Oda Dokusu Çıkarma]]
- [[_COMMUNITY_Google Hesabı Bağlantısı|Google Hesabı Bağlantısı]]
- [[_COMMUNITY_Uygulama Kökü|Uygulama Kökü]]
- [[_COMMUNITY_Oda Gezinme HUD'u|Oda Gezinme HUD'u]]
- [[_COMMUNITY_Pano Izgarası|Pano Izgarası]]
- [[_COMMUNITY_Vurgu Kalemi Katmanı|Vurgu Kalemi Katmanı]]
- [[_COMMUNITY_Kota Satırı Arayüzü|Kota Satırı Arayüzü]]
- [[_COMMUNITY_Blok Seçimi Çubuğu|Blok Seçimi Çubuğu]]
- [[_COMMUNITY_Proje Görselleri|Proje Görselleri]]
- [[_COMMUNITY_GIF Kare İşçisi|GIF Kare İşçisi]]
- [[_COMMUNITY_Oda Oluşturma Modalı|Oda Oluşturma Modalı]]
- [[_COMMUNITY_Vurgu Yolları|Vurgu Yolları]]
- [[_COMMUNITY_Blok Geometrisi|Blok Geometrisi]]
- [[_COMMUNITY_Plan Notu|Plan Notu]]
- [[_COMMUNITY_Kütüphane Kararı A|Kütüphane Kararı A]]
- [[_COMMUNITY_Kütüphane Kararı B|Kütüphane Kararı B]]
- [[_COMMUNITY_Kütüphane Kararı C|Kütüphane Kararı C]]
- [[_COMMUNITY_Defter Kararı A|Defter Kararı A]]
- [[_COMMUNITY_Defter Kararı B|Defter Kararı B]]
- [[_COMMUNITY_Defter Kararı C|Defter Kararı C]]

## God Nodes (most connected - your core abstractions)
1. `join()` - 66 edges
2. `test()` - 56 edges
3. `replace()` - 51 edges
4. `call()` - 47 edges
5. `PersistentSession` - 23 edges
6. `clipboardToMarkdown()` - 18 edges
7. `formatRange()` - 14 edges
8. `Session Tiles Roadmap (Asama 1-9)` - 14 edges
9. `ASAMA 3 Report: Spawn diet` - 14 edges
10. `persistent()` - 13 edges

## Surprising Connections (you probably didn't know these)
- `checkTodoApiPlus()` --semantically_similar_to--> `Deterministic oracle (oracle.js / oracle.json)`  [INFERRED] [semantically similar]
  scripts/bench.mjs → SESSION-YOL-HARITASI.md
- `HabitPage()` --shares_data_with--> `ShelfHabit`  [INFERRED]
  /home/sedat/projects/games/focus-room-main/src/pages/library/notebook/HabitPage.jsx → ALL-BOOKS-PLAN.md
- `PersistentSession` --references--> `Kill → Resume Canlı Testi (PAPATYA-42, ilk-tur cacheWrite 554)`  [INFERRED]
  server.js → bench/FAZ3.md
- `verifyGoal()` --references--> `verify false-positive finding retracted`  [INFERRED]
  server.js → bench/ASAMA5.md
- `LoopRunner` --references--> `FOCUS_ROOM_LOOP_EPOCH switch`  [INFERRED]
  server.js → bench/ASAMA5.md

## Hyperedges (group relationships)
- **Genel-Fix Güvenlik Bulguları (server.js girdi doğrulama açıkları)** — plan_slide_from_path_vuln, plan_fetch_url_ssrf, plan_multer_sanitization, plan_genel_fix_plani [EXTRACTED 1.00]
- **Token/Parite Faz Pipeline (baseline → faz2 → faz3 → parite kapanışı)** — baseline_faz1_baseline, faz2_cache_prefix_sabitleme, faz3_transport_hijyeni, parite_yetenek_tablosu, method_kanitla_ilerleme [EXTRACTED 1.00]
- **Quota measurement pipeline (turn record -> ledger -> API -> tile)** — quotaledger_turnrecord, quotaledger_accumulate, quotaledger_quotapoints, server_api_usage_daily, session_yol_haritasi_asama8 [INFERRED 0.80]
- **Library notebook opened in-game via single gate** — keyhandler_openheldnotebook, new_defter_plan_notebookopen_gate, notebookhost_notebookhost, librarynotebookoverlay_librarynotebookoverlay, notebookscreen_notebookview [EXTRACTED 0.90]
- **Roadmap items refuted by measurement** — asama3_json_schema_rejected, asama5_fresh_rejected, asama5_oracle_not_shipped, asama3_short_reply_deferred, session_yol_haritasi_status_table [EXTRACTED 0.85]

## Communities

### Community 0 - "Sunucu Çekirdeği ve Kota Defteri"
Cohesion: 0.03
Nodes (83): migrate(), readJson(), accumulate(), estimateLegacyPoints(), isColdTurn(), loadWeights(), modelFamily(), modelUsageDelta() (+75 more)

### Community 1 - "Session Maliyet Raporları (Aşama 1-10)"
Cohesion: 0.02
Nodes (132): Agent pkill killed bench backend, Asama 1 baseline (3 scenarios), Side finding: 2nd turn writes ~11.3K cache, CLI contract: usage per turn, modelUsage cumulative, ASAMA 1 Report: Quota measurement, Limits: third-party weights, Haiku unmeasured, ASAMA 2a Report: Spawn profiles, Rationale: split 2a/2b; move classes with Loop v2 (+124 more)

### Community 2 - "Zengin Metin → Markdown Dönüşümü"
Cohesion: 0.04
Nodes (81): pasteMsgView(), saveImageItem(), CategoryManager(), looksMojibake(), cellAlign(), cleanup(), clipboardToMarkdown(), closestTag() (+73 more)

### Community 3 - "Zaman Çizelgesi ve Takvim Modeli"
Cohesion: 0.05
Nodes (74): cardShell(), NoteCard(), NoteCardNarrow(), MonthGrid(), NoteChip(), chipBtn(), NoteEditor(), parseTimeline() (+66 more)

### Community 4 - "Medya Tile'ları ve Kütüphane Formu"
Cohesion: 0.03
Nodes (31): parseDefterTile(), openHeldNotebook(), createLibraryBook(), editLibraryBook(), libraryMeta(), openLibraryForm(), settleLibraryForm(), LibraryFormOverlay() (+23 more)

### Community 5 - "Defter Blokları, İşaretler, Pano"
Cohesion: 0.05
Nodes (47): deleteAttachmentFile(), duplicateAttachmentFile(), attachmentNames(), blocksText(), clearClipboard(), deleteBlockFiles(), deleteContentFiles(), putOnClipboard() (+39 more)

### Community 6 - "Canvas Kartları ve Markdown Çizimi"
Cohesion: 0.04
Nodes (39): ArrowLayer(), CanvasMesh(), a4MaxH(), buildInstaItem(), buildPasteItems(), copyImageToClipboard(), disposePoolAudio(), fetchImageBlob() (+31 more)

### Community 7 - "Kütüphane İstemci API'si"
Cohesion: 0.08
Nodes (50): call(), clearHabits(), createBoardNote(), createCategory(), createHabit(), createNote(), createNotebook(), deleteBoardNote() (+42 more)

### Community 8 - "Markdown Görünümü ve Kopyalama"
Cohesion: 0.06
Nodes (38): LiveDocText(), pointAt(), RawDocText(), signature(), UnitInput(), wrapperStyle(), writeSelection(), bounds() (+30 more)

### Community 9 - "Defter Ekranı ve GIF Kareleri"
Cohesion: 0.05
Nodes (35): setRawMarkdown(), frameDelayMs(), getGifFrames(), planGif(), pump(), status(), dateRef(), hasNumberedPages() (+27 more)

### Community 10 - "Defter Düzeni ve ISO Haftalar"
Cohesion: 0.08
Nodes (38): CalendarPage(), CalendarScreen(), FavoriteCard(), headingOf(), pageKeyOf(), previewOf(), DayCell(), HabitPage() (+30 more)

### Community 11 - "Kütüphane/Defter Planları"
Cohesion: 0.06
Nodes (40): Date-based ref (YYYYMMDD) for agenda, all-books: Home = Seyir Defteri Library, Drawing Mode (pen/eraser/select), Pano corkboard tab (/pano), Responsive shelf bays (2D grid), RN to Web Component Mapping, Routes: / library, /worlds, /notebook?id=, Rationale: Shelf* table prefix avoids collision with Category/Notebook (+32 more)

### Community 12 - "Ekler ve Pano Yapıştırma"
Cohesion: 0.06
Nodes (26): chooseFile(), clipboardHasImage(), cropAttachmentImage(), fileAttachment(), imageAttachment(), imageSize(), pasteImageFromClipboard(), pickFile() (+18 more)

### Community 13 - "Blok Ayrıştırma ve Görsel Düzeni"
Cohesion: 0.07
Nodes (27): /api/library/attachments, attachmentUrl(), openAttachment(), blockRanges(), blocksFromMarkdown(), counted(), finish(), isHeadingBlock() (+19 more)

### Community 14 - "Kitaplık Rafı ve Kapaklar"
Cohesion: 0.06
Nodes (23): BookCover(), bayLeft(), Bookshelf(), contentHeight(), measure(), previewSlot(), rowTop(), ShelfBook() (+15 more)

### Community 15 - "Tema ve El Yazısı Arayüzü"
Cohesion: 0.07
Nodes (25): Seyir Defteri mobile app (Expo/RN source), BottomBar(), Column(), initialValue(), pad(), TimeMenu(), DocumentBar(), boxTilt() (+17 more)

### Community 16 - "Bench ve VS Code Parite Betikleri"
Cohesion: 0.22
Nodes (21): api(), checkChat3(), checkTodoApi(), checkTodoApiPlus(), cleanBenchProjectDir(), driveSSE(), ensureBenchRoom(), freePort() (+13 more)

### Community 17 - "Oyuncu Hareketi ve Kapılar"
Cohesion: 0.13
Nodes (12): DoorPlane(), doorWorldPos(), applyRingCollision(), canPassThrough(), canPassThroughRing(), decodeWallId(), encodeWallId(), getDoorInstanceIds() (+4 more)

### Community 18 - "Çizim Vuruşları"
Cohesion: 0.12
Nodes (9): drawColorOf(), drawWidthOf(), segmentDistance2(), strokeHit(), strokesBounds(), DrawingActions(), DrawingBar(), DrawingSurface() (+1 more)

### Community 19 - "Kenar Durumları ve Güvenlik Kararları"
Cohesion: 0.11
Nodes (20): Edge cases K1-K19, K1: drei PointerLockControls locks on every document click, K5: Esc closes innermost layer first, Bilinçli Erteleme Gerekçesi: keyfi dosya/URL okuma yerel uygulamanın amaçlanan özelliği, /api/fetch-url SSRF Açığı, /api/slide-from-path Keyfi Dosya Okuma Açığı, 3D Interactive Media Gallery (Focus Room), Aspect Ratio Locking (+12 more)

### Community 20 - "Tile Oluşturma Modalı ve Yapışkan Not"
Cohesion: 0.17
Nodes (11): EditModal(), fitStickyText(), getMeasurer(), largestFit(), measurable(), normalizeStickyColor(), normalizeStickyText(), parseStickyContent() (+3 more)

### Community 21 - "Efor Seviyeleri ve Seçici"
Cohesion: 0.23
Nodes (12): canonicalModel(), isEffortLevel(), modelEffortInfo(), normalizeEffortSetting(), resolveAutoEffort(), runsAs(), autoDescription(), EffortPicker() (+4 more)

### Community 22 - "Markdown Düzenleme Kısayolları"
Cohesion: 0.29
Nodes (7): insideFence(), lineEnd(), linePrefixFor(), lineStart(), markdownEnter(), toggleLines(), toggleTask()

### Community 23 - "Dünya Seçimi Ekranı"
Cohesion: 0.22
Nodes (3): ContextCard(), hashIndex(), WorldSelect()

### Community 24 - "Oda Dokusu Çıkarma"
Cohesion: 0.22
Nodes (6): flatten(), normal_from(), Aydınlatmayı böl, tonu koru; ortalama parlaklık = target. Işık, görüntü cells=(s, Doygunluğu azalt, ortalama rengi hedefe taşı (dokudaki değişim korunur), Parlaklığı yükseklik sayıp Sobel ile OpenGL normal haritası (y yukarı), tint_to()

### Community 25 - "Google Hesabı Bağlantısı"
Cohesion: 0.43
Nodes (7): askGoogleEmail(), ensureGoogleEmail(), getGoogleEmail(), isEmail(), isGoogleHost(), setGoogleEmail(), withAuthUser()

### Community 26 - "Uygulama Kökü"
Cohesion: 0.29
Nodes (1): SceneErrorBoundary

### Community 27 - "Oda Gezinme HUD'u"
Cohesion: 0.33
Nodes (3): RoomNavHUD(), getAncestors(), getRootRoom()

### Community 28 - "Pano Izgarası"
Cohesion: 0.4
Nodes (2): BoardGrid(), measure()

### Community 29 - "Vurgu Kalemi Katmanı"
Cohesion: 0.4
Nodes (2): rangeRects(), textPoint()

### Community 30 - "Kota Satırı Arayüzü"
Cohesion: 0.33
Nodes (2): fmtQuota(), QuotaLine()

### Community 32 - "Blok Seçimi Çubuğu"
Cohesion: 0.33
Nodes (2): blockClipboard, BlockSelection()

### Community 33 - "Proje Görselleri"
Cohesion: 0.53
Nodes (6): Focus Room Application, Hero Image - Isometric Room Layers, React JavaScript Library, React Logo SVG, Vite Logo SVG, Vite Build Tool

### Community 34 - "GIF Kare İşçisi"
Cohesion: 0.5
Nodes (2): decodeRole(), downscale()

### Community 43 - "Oda Oluşturma Modalı"
Cohesion: 0.67
Nodes (2): parseWallId(), RoomModal()

### Community 49 - "Vurgu Yolları"
Cohesion: 1.0
Nodes (2): seeded(), strokePaths()

### Community 53 - "Blok Geometrisi"
Cohesion: 1.0
Nodes (2): blockAtPoint(), rowRects()

### Community 75 - "Plan Notu"
Cohesion: 1.0
Nodes (1): Multer Dosya Adı Sanitizasyonu (path traversal düzeltmesi)

### Community 76 - "Kütüphane Kararı A"
Cohesion: 1.0
Nodes (1): Rationale: library server code in module, not server.js monolith

### Community 77 - "Kütüphane Kararı B"
Cohesion: 1.0
Nodes (1): Raw Markdown Mode (documentSettings)

### Community 78 - "Kütüphane Kararı C"
Cohesion: 1.0
Nodes (1): markdownEdit (toggleInline/toggleLines)

### Community 79 - "Defter Kararı A"
Cohesion: 1.0
Nodes (1): Rationale: embed library screen, do not copy

### Community 80 - "Defter Kararı B"
Cohesion: 1.0
Nodes (1): heldNotebook state

### Community 81 - "Defter Kararı C"
Cohesion: 1.0
Nodes (1): Decision: B with no held notebook shows warning only

## Knowledge Gaps
- **68 isolated node(s):** `Aydınlatmayı böl, tonu koru; ortalama parlaklık = target. Işık, görüntü cells=(s`, `Doygunluğu azalt, ortalama rengi hedefe taşı (dokudaki değişim korunur)`, `Parlaklığı yükseklik sayıp Sobel ile OpenGL normal haritası (y yukarı)`, `/api/slide-from-path Keyfi Dosya Okuma Açığı`, `Multer Dosya Adı Sanitizasyonu (path traversal düzeltmesi)` (+63 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **Thin community `Uygulama Kökü`** (7 nodes): `App()`, `SceneErrorBoundary`, `.componentDidCatch()`, `.constructor()`, `.getDerivedStateFromError()`, `.render()`, `App.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Pano Izgarası`** (6 nodes): `BoardGrid()`, `clamp()`, `measure()`, `slotLeft()`, `slotTop()`, `BoardGrid.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Vurgu Kalemi Katmanı`** (6 nodes): `byLine()`, `HighlightLayer()`, `HighlightStroke()`, `rangeRects()`, `textPoint()`, `HighlightStroke.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Kota Satırı Arayüzü`** (6 nodes): `contextWindowOf()`, `fmtQuota()`, `fmtTokens()`, `QuotaLine()`, `QuotaLine.jsx`, `quotaFormat.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Blok Seçimi Çubuğu`** (6 nodes): `blockClipboard`, `BarRule()`, `BlockSelection()`, `PasteButton()`, `SelectionBar()`, `BlockSelection.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `GIF Kare İşçisi`** (5 nodes): `decodeRole()`, `downscale()`, `encodeRole()`, `frameName()`, `gifFramesWorker.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Oda Oluşturma Modalı`** (4 nodes): `configForLayer()`, `parseWallId()`, `RoomModal()`, `RoomModal.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Vurgu Yolları`** (3 nodes): `seeded()`, `strokePaths()`, `highlightPaths.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Blok Geometrisi`** (3 nodes): `blockAtPoint()`, `rowRects()`, `geometry.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Plan Notu`** (1 nodes): `Multer Dosya Adı Sanitizasyonu (path traversal düzeltmesi)`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Kütüphane Kararı A`** (1 nodes): `Rationale: library server code in module, not server.js monolith`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Kütüphane Kararı B`** (1 nodes): `Raw Markdown Mode (documentSettings)`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Kütüphane Kararı C`** (1 nodes): `markdownEdit (toggleInline/toggleLines)`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Defter Kararı A`** (1 nodes): `Rationale: embed library screen, do not copy`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Defter Kararı B`** (1 nodes): `heldNotebook state`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Defter Kararı C`** (1 nodes): `Decision: B with no held notebook shows warning only`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `join()` connect `Sunucu Çekirdeği ve Kota Defteri` to `Zengin Metin → Markdown Dönüşümü`, `Zaman Çizelgesi ve Takvim Modeli`, `Medya Tile'ları ve Kütüphane Formu`, `Defter Blokları, İşaretler, Pano`, `Canvas Kartları ve Markdown Çizimi`, `Markdown Görünümü ve Kopyalama`, `Defter Ekranı ve GIF Kareleri`, `Defter Düzeni ve ISO Haftalar`, `Kütüphane/Defter Planları`, `Ekler ve Pano Yapıştırma`, `Blok Ayrıştırma ve Görsel Düzeni`, `Tema ve El Yazısı Arayüzü`, `Bench ve VS Code Parite Betikleri`, `Efor Seviyeleri ve Seçici`, `Markdown Düzenleme Kısayolları`?**
  _High betweenness centrality (0.216) - this node is a cross-community bridge._
- **Why does `test()` connect `Zengin Metin → Markdown Dönüşümü` to `Sunucu Çekirdeği ve Kota Defteri`, `Session Maliyet Raporları (Aşama 1-10)`, `Zaman Çizelgesi ve Takvim Modeli`, `Canvas Kartları ve Markdown Çizimi`, `Markdown Görünümü ve Kopyalama`, `Defter Düzeni ve ISO Haftalar`, `Kütüphane/Defter Planları`, `Ekler ve Pano Yapıştırma`, `Blok Ayrıştırma ve Görsel Düzeni`, `Bench ve VS Code Parite Betikleri`, `Tile Oluşturma Modalı ve Yapışkan Not`, `Efor Seviyeleri ve Seçici`, `Markdown Düzenleme Kısayolları`, `Google Hesabı Bağlantısı`?**
  _High betweenness centrality (0.139) - this node is a cross-community bridge._
- **Why does `replace()` connect `Zengin Metin → Markdown Dönüşümü` to `Sunucu Çekirdeği ve Kota Defteri`, `Medya Tile'ları ve Kütüphane Formu`, `Defter Blokları, İşaretler, Pano`, `Canvas Kartları ve Markdown Çizimi`, `Markdown Görünümü ve Kopyalama`, `Defter Ekranı ve GIF Kareleri`, `Kütüphane/Defter Planları`, `Ekler ve Pano Yapıştırma`, `Blok Ayrıştırma ve Görsel Düzeni`, `Bench ve VS Code Parite Betikleri`, `Çizim Vuruşları`, `Tile Oluşturma Modalı ve Yapışkan Not`, `Kota Satırı Arayüzü`?**
  _High betweenness centrality (0.137) - this node is a cross-community bridge._
- **Are the 65 inferred relationships involving `join()` (e.g. with `unlinkUploads()` and `copyUpload()`) actually correct?**
  _`join()` has 65 INFERRED edges - model-reasoned connections that need verification._
- **Are the 54 inferred relationships involving `test()` (e.g. with `checkBashCommand()` and `stickyContent()`) actually correct?**
  _`test()` has 54 INFERRED edges - model-reasoned connections that need verification._
- **Are the 47 inferred relationships involving `replace()` (e.g. with `diskName()` and `stickyContent()`) actually correct?**
  _`replace()` has 47 INFERRED edges - model-reasoned connections that need verification._
- **Are the 3 inferred relationships involving `PersistentSession` (e.g. with `Kill → Resume Canlı Testi (PAPATYA-42, ilk-tur cacheWrite 554)` and `turnRecord()`) actually correct?**
  _`PersistentSession` has 3 INFERRED edges - model-reasoned connections that need verification._