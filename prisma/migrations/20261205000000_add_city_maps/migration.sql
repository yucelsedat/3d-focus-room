BEGIN;

CREATE TABLE IF NOT EXISTS "CityMap" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "CityMap" ("id", "name") VALUES ('default', 'Ana Şehir') ON CONFLICT ("id") DO NOTHING;

-- Preserve placement relationships while replacing the legacy coordinate constraint.
-- The one-column join supplies the default map only on databases without mapId.
CREATE TEMP TABLE "CityBuildingRoomBackup" AS SELECT * FROM "CityBuildingRoom";
CREATE TEMP TABLE "CityRoomDiagramEdgeBackup" AS SELECT * FROM "CityRoomDiagramEdge";

CREATE TABLE "NewCityBuilding" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "x" INTEGER NOT NULL,
  "y" INTEGER NOT NULL,
  "type" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "mapId" TEXT NOT NULL,
  FOREIGN KEY ("mapId") REFERENCES "CityMap" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "NewCityBuilding" ("id", "x", "y", "type", "name", "mapId")
SELECT "id", "x", "y", "type", "name", "mapId"
FROM "CityBuilding" NATURAL LEFT JOIN (SELECT 'default' AS "mapId");
DELETE FROM "CityBuildingRoom";
DELETE FROM "CityRoomDiagramEdge";
DROP TABLE "CityBuilding";
ALTER TABLE "NewCityBuilding" RENAME TO "CityBuilding";
CREATE UNIQUE INDEX "CityBuilding_mapId_x_y_key" ON "CityBuilding" ("mapId", "x", "y");

INSERT INTO "CityBuildingRoom" ("buildingId", "roomId")
SELECT "buildingId", "roomId" FROM "CityBuildingRoomBackup";
INSERT INTO "CityRoomDiagramEdge" ("parentId", "buildingId", "shared")
SELECT "parentId", "buildingId", "shared" FROM "CityRoomDiagramEdgeBackup";
DROP TABLE "CityBuildingRoomBackup";
DROP TABLE "CityRoomDiagramEdgeBackup";

CREATE TABLE "NewCityChunk" (
  "mapId" TEXT NOT NULL,
  "x" INTEGER NOT NULL,
  "y" INTEGER NOT NULL,
  PRIMARY KEY ("mapId", "x", "y"),
  FOREIGN KEY ("mapId") REFERENCES "CityMap" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "NewCityChunk" ("x", "y", "mapId")
SELECT "x", "y", "mapId"
FROM "CityChunk" NATURAL LEFT JOIN (SELECT 'default' AS "mapId");
DROP TABLE "CityChunk";
ALTER TABLE "NewCityChunk" RENAME TO "CityChunk";

COMMIT;
