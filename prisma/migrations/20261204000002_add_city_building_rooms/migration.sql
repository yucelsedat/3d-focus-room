CREATE TABLE IF NOT EXISTS "CityBuildingRoom" (
  "buildingId" TEXT NOT NULL PRIMARY KEY,
  "roomId" TEXT NOT NULL,
  FOREIGN KEY ("buildingId") REFERENCES "CityBuilding" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("roomId") REFERENCES "Room" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "CityBuildingRoom_roomId_idx" ON "CityBuildingRoom" ("roomId");
