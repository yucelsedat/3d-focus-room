CREATE TABLE IF NOT EXISTS "CityRoomDiagramEdge" (
  "parentId" TEXT NOT NULL,
  "buildingId" TEXT NOT NULL,
  "shared" BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY ("parentId", "buildingId"),
  FOREIGN KEY ("parentId") REFERENCES "CityBuilding" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("buildingId") REFERENCES "CityBuilding" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "CityRoomDiagramEdge_buildingId_idx" ON "CityRoomDiagramEdge" ("buildingId");
