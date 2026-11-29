# Graph Report - focus-room-main  (2026-11-29)

## Corpus Check
- 183 files · ~282,301 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 1646 nodes · 3071 edges · 43 communities detected
- Extraction: 74% EXTRACTED · 26% INFERRED · 0% AMBIGUOUS · INFERRED: 808 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Kod roomEnv.js, server.js|Kod: roomEnv.js, server.js]]
- [[_COMMUNITY_Canvas Kartları ve Markdown Çizimi|Canvas Kartları ve Markdown Çizimi]]
- [[_COMMUNITY_Tile Oluşturma Modalı ve Yapışkan Not|Tile Oluşturma Modalı ve Yapışkan Not]]
- [[_COMMUNITY_Zaman Çizelgesi ve Takvim Modeli|Zaman Çizelgesi ve Takvim Modeli]]
- [[_COMMUNITY_Kota Ölçümü Bulguları (Aşama 1)|Kota Ölçümü Bulguları (Aşama 1)]]
- [[_COMMUNITY_Defter Düzeni ve ISO Haftalar|Defter Düzeni ve ISO Haftalar]]
- [[_COMMUNITY_Kod bench.mjs, bench-scenarios.mjs|Kod: bench.mjs, bench-scenarios.mjs]]
- [[_COMMUNITY_Kota Defteri Hesapları|Kota Defteri Hesapları]]
- [[_COMMUNITY_Sunucu Çekirdeği ve Kota Defteri|Sunucu Çekirdeği ve Kota Defteri]]
- [[_COMMUNITY_Kütüphane İstemci API'si|Kütüphane İstemci API'si]]
- [[_COMMUNITY_Medya Tile'ları ve Kütüphane Formu|Medya Tile'ları ve Kütüphane Formu]]
- [[_COMMUNITY_Ek Dosyaları ve Görsel Seçimi|Ek Dosyaları ve Görsel Seçimi]]
- [[_COMMUNITY_Oda Ekibi 3D (agentfloor) ve MultiAgent|Oda Ekibi 3D (agentfloor) ve MultiAgent]]
- [[_COMMUNITY_Kütüphane Görsel Yerleşimi|Kütüphane Görsel Yerleşimi]]
- [[_COMMUNITY_Kenar Durumları ve Güvenlik Kararları|Kenar Durumları ve Güvenlik Kararları]]
- [[_COMMUNITY_Kod MarkdownView.jsx, DocText.jsx|Kod: MarkdownView.jsx, DocText.jsx]]
- [[_COMMUNITY_Tile Mesh Bileşenleri|Tile Mesh Bileşenleri]]
- [[_COMMUNITY_Kod quotaLedger.js|Kod: quotaLedger.js]]
- [[_COMMUNITY_Tema ve El Yazısı Arayüzü|Tema ve El Yazısı Arayüzü]]
- [[_COMMUNITY_Ekler ve Pano Yapıştırma|Ekler ve Pano Yapıştırma]]
- [[_COMMUNITY_Dünya Seçimi Ekranı|Dünya Seçimi Ekranı]]
- [[_COMMUNITY_Markdown Satır Düzenleme Kısayolları|Markdown Satır Düzenleme Kısayolları]]
- [[_COMMUNITY_Oda Dokusu Çıkarma|Oda Dokusu Çıkarma]]
- [[_COMMUNITY_Google Hesabı Bağlantısı|Google Hesabı Bağlantısı]]
- [[_COMMUNITY_Uygulama Kökü|Uygulama Kökü]]
- [[_COMMUNITY_Kota Satırı Arayüzü|Kota Satırı Arayüzü]]
- [[_COMMUNITY_Pano Izgarası|Pano Izgarası]]
- [[_COMMUNITY_MultiAgent Gövdesi ve Kontroller|MultiAgent Gövdesi ve Kontroller]]
- [[_COMMUNITY_Proje Görselleri|Proje Görselleri]]
- [[_COMMUNITY_GIF Kare İşçisi|GIF Kare İşçisi]]
- [[_COMMUNITY_Vurgu Yolları|Vurgu Yolları]]
- [[_COMMUNITY_Model Listesi ve Seçenekleri|Model Listesi ve Seçenekleri]]
- [[_COMMUNITY_Blok Geometrisi|Blok Geometrisi]]
- [[_COMMUNITY_Plan Notu|Plan Notu]]
- [[_COMMUNITY_Belge PARITE|Belge: PARITE.md]]
- [[_COMMUNITY_KütüphaneDefter Planları|Kütüphane/Defter Planları]]
- [[_COMMUNITY_Kütüphane Kararı A|Kütüphane Kararı A]]
- [[_COMMUNITY_Community 79|Community 79]]
- [[_COMMUNITY_Kütüphane Kararı C|Kütüphane Kararı C]]
- [[_COMMUNITY_Community 81|Community 81]]
- [[_COMMUNITY_Belge NEW-DEFTER-PLAN|Belge: NEW-DEFTER-PLAN.md]]
- [[_COMMUNITY_Defter Kararı B|Defter Kararı B]]
- [[_COMMUNITY_Defter Kararı C|Defter Kararı C]]

## God Nodes (most connected - your core abstractions)
1. `join()` - 102 edges
2. `replace()` - 61 edges
3. `test()` - 60 edges
4. `test()` - 56 edges
5. `call()` - 48 edges
6. `PersistentSession` - 24 edges
7. `clipboardToMarkdown()` - 19 edges
8. `MultiAgentRunner` - 16 edges
9. `persistent()` - 16 edges
10. `writeEnv()` - 15 edges

## Surprising Connections (you probably didn't know these)
- `checkTodoApiPlus()` --semantically_similar_to--> `Deterministic oracle (oracle.js / oracle.json)`  [INFERRED] [semantically similar]
  scripts/bench.mjs → SESSION-YOL-HARITASI.md
- `checkBashCommand()` --references--> `Measured Status Table (2026-11-28)`  [INFERRED]
  bash-guard-hook.js → SESSION-YOL-HARITASI.md
- `PersistentSession` --references--> `Kill → Resume Canlı Testi (PAPATYA-42, ilk-tur cacheWrite 554)`  [INFERRED]
  server.js → bench/FAZ3.md
- `PersistentSession` --references--> `T arm: tile chat (no loop)`  [INFERRED]
  server.js → bench/ASAMA10.md
- `verifyGoal()` --references--> `verify false-positive finding retracted`  [INFERRED]
  server.js → bench/ASAMA5.md

## Hyperedges (group relationships)
- **Genel-Fix Güvenlik Bulguları (server.js girdi doğrulama açıkları)** — plan_slide_from_path_vuln, plan_fetch_url_ssrf, plan_multer_sanitization, plan_genel_fix_plani [EXTRACTED 1.00]
- **Token/Parite Faz Pipeline (baseline → faz2 → faz3 → parite kapanışı)** — baseline_faz1_baseline, faz2_cache_prefix_sabitleme, faz3_transport_hijyeni, parite_yetenek_tablosu, method_kanitla_ilerleme [EXTRACTED 1.00]
- **Quota measurement pipeline (turn record -> ledger -> API -> tile)** — quotaledger_turnrecord, quotaledger_accumulate, quotaledger_quotapoints, server_api_usage_daily, session_yol_haritasi_asama8 [INFERRED 0.80]
- **Library notebook opened in-game via single gate** — keyhandler_openheldnotebook, new_defter_plan_notebookopen_gate, notebookhost_notebookhost, librarynotebookoverlay_librarynotebookoverlay, notebookscreen_notebookview [EXTRACTED 0.90]
- **Roadmap items refuted by measurement** — asama3_json_schema_rejected, asama5_fresh_rejected, asama5_oracle_not_shipped, asama3_short_reply_deferred, session_yol_haritasi_status_table [EXTRACTED 0.85]
- **Three-arm VS Code parity benchmark** — asama10_vscode_arm, asama10_tile_chat_arm, asama10_tile_loop_arm, scripts_parity_vscode_mjs, scripts_bench_scenarios_mjs, asama10_deterministic_quality_check [EXTRACTED 0.90]
- **Per-request fixed load in user environment** — asama10_fixed_load, asama10_skill_listing, asama10_plugin_mcp_instructions, asama10_global_claude_md, asama10_dynamic_prompt_sections [EXTRACTED 0.95]

## Communities

### Community 0 - "Kod: roomEnv.js, server.js"
Cohesion: 0.03
Nodes (100): provisionBenchEnv(), migrate(), readJson(), emit(), agentsDir(), buildMcpConfig(), buildProposePrompt(), copySkill() (+92 more)

### Community 1 - "Canvas Kartları ve Markdown Çizimi"
Cohesion: 0.03
Nodes (120): ArrowLayer(), checkBashCommand(), emit(), finish(), isHeadingBlock(), splitAt(), CanvasMesh(), buildInstaItem() (+112 more)

### Community 2 - "Tile Oluşturma Modalı ve Yapışkan Not"
Cohesion: 0.02
Nodes (74): badge(), Character, Courier, pathToSeat(), demoTimeline(), playDemo(), say(), tool() (+66 more)

### Community 3 - "Zaman Çizelgesi ve Takvim Modeli"
Cohesion: 0.04
Nodes (83): a4MaxH(), cardShell(), LinkCard(), NoteCard(), NoteCardNarrow(), mdTileWidth(), measureMdCols(), parseMd() (+75 more)

### Community 4 - "Kota Ölçümü Bulguları (Aşama 1)"
Cohesion: 0.03
Nodes (109): Dynamic system prompt sections, Fixed load ~31K tokens/request (65K vs 34K context), Global ~/.claude/CLAUDE.md, Plugin and MCP instructions, Skill listing (56 skills), Agent pkill killed bench backend, Asama 1 baseline (3 scenarios), Side finding: 2nd turn writes ~11.3K cache (+101 more)

### Community 5 - "Defter Düzeni ve ISO Haftalar"
Cohesion: 0.04
Nodes (67): CalendarPage(), CalendarScreen(), CategoryManager(), FavoriteCard(), headingOf(), pageKeyOf(), previewOf(), DayCell() (+59 more)

### Community 6 - "Kod: bench.mjs, bench-scenarios.mjs"
Cohesion: 0.05
Nodes (68): Alternating runs (V, T, L, V, T, ...), Clean env (leaked CLAUDE* vars removed), Long sessions cost via context growth (~366K avg), Copying VS Code would make the tile pricier, VS Code efficiency is not token price (same CLI, price, 1h cache), Cost breakdown V - T = 0.0091 (cache write 53%, output 35%, cache read 11%), Deterministic quality check (bench.mjs --check-only), Effort high (VS Code) vs medium (tile): +25% output (+60 more)

### Community 7 - "Kota Defteri Hesapları"
Cohesion: 0.05
Nodes (41): disposePoolAudio(), frameDelayMs(), getGifFrames(), planGif(), pump(), status(), LibraryPage(), addWorktree() (+33 more)

### Community 8 - "Sunucu Çekirdeği ve Kota Defteri"
Cohesion: 0.04
Nodes (52): duplicateAttachmentFile(), attachmentNames(), withCopiedFiles(), blockRanges(), blocksFromMarkdown(), counted(), isSeparator(), joinBlocks() (+44 more)

### Community 9 - "Kütüphane İstemci API'si"
Cohesion: 0.07
Nodes (58): call(), clearHabits(), createBoardNote(), createCategory(), createHabit(), createNote(), createNotebook(), deleteBoardNote() (+50 more)

### Community 10 - "Medya Tile'ları ve Kütüphane Formu"
Cohesion: 0.05
Nodes (37): BookCover(), bayLeft(), Bookshelf(), contentHeight(), measure(), previewSlot(), rowTop(), ShelfBook() (+29 more)

### Community 11 - "Ek Dosyaları ve Görsel Seçimi"
Cohesion: 0.06
Nodes (36): attachmentUrl(), chooseFile(), clipboardHasImage(), cropAttachmentImage(), deleteAttachmentFile(), fileAttachment(), imageAttachment(), imageSize() (+28 more)

### Community 12 - "Oda Ekibi 3D (agentfloor) ve MultiAgent"
Cohesion: 0.08
Nodes (31): AgentCrew(), doorPoints(), DoorPlane(), doorWorldPos(), base(), clip(), crewReducer(), describeTool() (+23 more)

### Community 13 - "Kütüphane Görsel Yerleşimi"
Cohesion: 0.07
Nodes (22): /api/library/attachments, imageName(), frameSize(), imageFrame(), imageLeft(), imageRect(), layoutBlockImages(), ImageViewer() (+14 more)

### Community 14 - "Kenar Durumları ve Güvenlik Kararları"
Cohesion: 0.06
Nodes (37): all-books: Home = Seyir Defteri Library, Drawing Mode (pen/eraser/select), Pano corkboard tab (/pano), Responsive shelf bays (2D grid), RN to Web Component Mapping, Routes: / library, /worlds, /notebook?id=, Seyir Defteri mobile app (Expo/RN source), Per-phase verification: lint, build, isolated DB smoke (+29 more)

### Community 15 - "Kod: MarkdownView.jsx, DocText.jsx"
Cohesion: 0.09
Nodes (25): LiveDocText(), pointAt(), RawDocText(), signature(), UnitInput(), wrapperStyle(), writeSelection(), childLists() (+17 more)

### Community 16 - "Tile Mesh Bileşenleri"
Cohesion: 0.06
Nodes (7): parseDefterTile(), DefterTileMesh(), relTime(), SessionMesh(), SkillChatMesh(), TextureErrorBoundary, YoutubeMesh()

### Community 17 - "Kod: quotaLedger.js"
Cohesion: 0.1
Nodes (20): MultiAgentTile(), accumulate(), estimateLegacyPoints(), isColdTurn(), loadWeights(), modelFamily(), modelUsageDelta(), normalizeModelEntry() (+12 more)

### Community 18 - "Tema ve El Yazısı Arayüzü"
Cohesion: 0.12
Nodes (16): BottomBar(), Column(), initialValue(), pad(), TimeMenu(), DocumentBar(), Pushpin(), contrast() (+8 more)

### Community 19 - "Ekler ve Pano Yapıştırma"
Cohesion: 0.12
Nodes (9): drawColorOf(), drawWidthOf(), segmentDistance2(), strokeHit(), strokesBounds(), DrawingActions(), DrawingBar(), DrawingSurface() (+1 more)

### Community 20 - "Dünya Seçimi Ekranı"
Cohesion: 0.22
Nodes (3): ContextCard(), hashIndex(), WorldSelect()

### Community 21 - "Markdown Satır Düzenleme Kısayolları"
Cohesion: 0.33
Nodes (6): insideFence(), lineEnd(), lineStart(), markdownEnter(), toggleLines(), toggleTask()

### Community 22 - "Oda Dokusu Çıkarma"
Cohesion: 0.22
Nodes (6): flatten(), normal_from(), Aydınlatmayı böl, tonu koru; ortalama parlaklık = target. Işık, görüntü cells=(s, Doygunluğu azalt, ortalama rengi hedefe taşı (dokudaki değişim korunur), Parlaklığı yükseklik sayıp Sobel ile OpenGL normal haritası (y yukarı), tint_to()

### Community 23 - "Google Hesabı Bağlantısı"
Cohesion: 0.43
Nodes (7): askGoogleEmail(), ensureGoogleEmail(), getGoogleEmail(), isEmail(), isGoogleHost(), setGoogleEmail(), withAuthUser()

### Community 24 - "Uygulama Kökü"
Cohesion: 0.29
Nodes (1): SceneErrorBoundary

### Community 25 - "Kota Satırı Arayüzü"
Cohesion: 0.29
Nodes (2): fmtQuota(), QuotaLine()

### Community 26 - "Pano Izgarası"
Cohesion: 0.4
Nodes (2): BoardGrid(), measure()

### Community 28 - "MultiAgent Gövdesi ve Kontroller"
Cohesion: 0.47
Nodes (4): btnStyle(), fmtUsage(), MultiAgentBody(), MultiAgentControls()

### Community 29 - "Proje Görselleri"
Cohesion: 0.53
Nodes (6): Focus Room Application, Hero Image - Isometric Room Layers, React JavaScript Library, React Logo SVG, Vite Logo SVG, Vite Build Tool

### Community 30 - "GIF Kare İşçisi"
Cohesion: 0.5
Nodes (2): decodeRole(), downscale()

### Community 45 - "Vurgu Yolları"
Cohesion: 1.0
Nodes (2): seeded(), strokePaths()

### Community 48 - "Model Listesi ve Seçenekleri"
Cohesion: 1.0
Nodes (2): modelLabel(), normalizeModel()

### Community 50 - "Blok Geometrisi"
Cohesion: 1.0
Nodes (2): blockAtPoint(), rowRects()

### Community 75 - "Plan Notu"
Cohesion: 1.0
Nodes (1): Multer Dosya Adı Sanitizasyonu (path traversal düzeltmesi)

### Community 76 - "Belge: PARITE.md"
Cohesion: 1.0
Nodes (1): Eşikli Regresyon-Guard Önerisi (bench --assert)

### Community 77 - "Kütüphane/Defter Planları"
Cohesion: 1.0
Nodes (1): Rationale: Shelf* table prefix avoids collision with Category/Notebook

### Community 78 - "Kütüphane Kararı A"
Cohesion: 1.0
Nodes (1): Rationale: snake_case API fields mirror mobile types

### Community 79 - "Community 79"
Cohesion: 1.0
Nodes (1): Rationale: library server code in module, not server.js monolith

### Community 80 - "Kütüphane Kararı C"
Cohesion: 1.0
Nodes (1): Date-based ref (YYYYMMDD) for agenda

### Community 81 - "Community 81"
Cohesion: 1.0
Nodes (1): Rationale: embed library screen, do not copy

### Community 82 - "Belge: NEW-DEFTER-PLAN.md"
Cohesion: 1.0
Nodes (1): Rationale: canvas item is reference only; server unchanged

### Community 83 - "Defter Kararı B"
Cohesion: 1.0
Nodes (1): heldNotebook state

### Community 84 - "Defter Kararı C"
Cohesion: 1.0
Nodes (1): Decision: B with no held notebook shows warning only

## Knowledge Gaps
- **73 isolated node(s):** `Aydınlatmayı böl, tonu koru; ortalama parlaklık = target. Işık, görüntü cells=(s`, `Doygunluğu azalt, ortalama rengi hedefe taşı (dokudaki değişim korunur)`, `Parlaklığı yükseklik sayıp Sobel ile OpenGL normal haritası (y yukarı)`, `/api/slide-from-path Keyfi Dosya Okuma Açığı`, `Multer Dosya Adı Sanitizasyonu (path traversal düzeltmesi)` (+68 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **Thin community `Uygulama Kökü`** (7 nodes): `App()`, `SceneErrorBoundary`, `.componentDidCatch()`, `.constructor()`, `.getDerivedStateFromError()`, `.render()`, `App.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Kota Satırı Arayüzü`** (7 nodes): `contextUsageOf()`, `contextWindowOf()`, `fmtQuota()`, `fmtTokens()`, `QuotaLine()`, `QuotaLine.jsx`, `quotaFormat.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Pano Izgarası`** (6 nodes): `BoardGrid()`, `clamp()`, `measure()`, `slotLeft()`, `slotTop()`, `BoardGrid.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `GIF Kare İşçisi`** (5 nodes): `decodeRole()`, `downscale()`, `encodeRole()`, `frameName()`, `gifFramesWorker.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Vurgu Yolları`** (3 nodes): `seeded()`, `strokePaths()`, `highlightPaths.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Model Listesi ve Seçenekleri`** (3 nodes): `modelLabel()`, `normalizeModel()`, `models.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Blok Geometrisi`** (3 nodes): `blockAtPoint()`, `rowRects()`, `geometry.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Plan Notu`** (1 nodes): `Multer Dosya Adı Sanitizasyonu (path traversal düzeltmesi)`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Belge: PARITE.md`** (1 nodes): `Eşikli Regresyon-Guard Önerisi (bench --assert)`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Kütüphane/Defter Planları`** (1 nodes): `Rationale: Shelf* table prefix avoids collision with Category/Notebook`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Kütüphane Kararı A`** (1 nodes): `Rationale: snake_case API fields mirror mobile types`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 79`** (1 nodes): `Rationale: library server code in module, not server.js monolith`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Kütüphane Kararı C`** (1 nodes): `Date-based ref (YYYYMMDD) for agenda`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 81`** (1 nodes): `Rationale: embed library screen, do not copy`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Belge: NEW-DEFTER-PLAN.md`** (1 nodes): `Rationale: canvas item is reference only; server unchanged`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Defter Kararı B`** (1 nodes): `heldNotebook state`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Defter Kararı C`** (1 nodes): `Decision: B with no held notebook shows warning only`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `join()` connect `Community 0` to `Community 1`, `Community 2`, `Community 3`, `Community 5`, `Community 6`, `Community 7`, `Community 8`, `Community 11`, `Community 12`, `Community 13`, `Community 15`, `Community 17`, `Community 18`, `Community 21`, `Community 28`?**
  _High betweenness centrality (0.183) - this node is a cross-community bridge._
- **Why does `replace()` connect `Community 1` to `Community 0`, `Community 2`, `Community 3`, `Community 5`, `Community 6`, `Community 7`, `Community 8`, `Community 11`, `Community 12`, `Community 15`, `Community 16`, `Community 19`, `Community 25`?**
  _High betweenness centrality (0.095) - this node is a cross-community bridge._
- **Why does `call()` connect `Community 9` to `Community 2`?**
  _High betweenness centrality (0.086) - this node is a cross-community bridge._
- **Are the 101 inferred relationships involving `join()` (e.g. with `unlinkUploads()` and `copyUpload()`) actually correct?**
  _`join()` has 101 INFERRED edges - model-reasoned connections that need verification._
- **Are the 57 inferred relationships involving `replace()` (e.g. with `diskName()` and `stickyContent()`) actually correct?**
  _`replace()` has 57 INFERRED edges - model-reasoned connections that need verification._
- **Are the 59 inferred relationships involving `test()` (e.g. with `checkBashCommand()` and `stickyContent()`) actually correct?**
  _`test()` has 59 INFERRED edges - model-reasoned connections that need verification._
- **Are the 54 inferred relationships involving `test()` (e.g. with `checkBashCommand()` and `stickyContent()`) actually correct?**
  _`test()` has 54 INFERRED edges - model-reasoned connections that need verification._