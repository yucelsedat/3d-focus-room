-- Kitaplık: odaya özgü defter. roomOnly = 1 olan defter kitaplıkta (raflar, kategori sayıları,
-- ayraçlar) görünmez; yalnız ona bakan duvar tile'ı (defter tile) ile yaşar, son tile duvardan
-- kaldırılınca içindekilerle birlikte silinir (server/library.js sweepRoomBooks).
ALTER TABLE "ShelfBook" ADD COLUMN "roomOnly" BOOLEAN NOT NULL DEFAULT false;
