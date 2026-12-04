CREATE TABLE IF NOT EXISTS "CityChunk" (
  "x" INTEGER NOT NULL,
  "y" INTEGER NOT NULL,
  PRIMARY KEY ("x", "y")
);

INSERT INTO "CityChunk" ("x", "y") VALUES (0, 0) ON CONFLICT ("x", "y") DO NOTHING;
