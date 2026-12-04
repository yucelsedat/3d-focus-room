CREATE TABLE IF NOT EXISTS "CityBuilding" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "x" INTEGER NOT NULL,
  "y" INTEGER NOT NULL,
  "type" TEXT NOT NULL,
  "name" TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "CityBuilding_x_y_key" ON "CityBuilding" ("x", "y");
