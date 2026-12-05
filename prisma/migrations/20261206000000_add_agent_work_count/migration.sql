CREATE TABLE "AgentWorkCount" (
    "mediaId" BIGINT NOT NULL,
    "agent" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("mediaId", "agent"),
    CONSTRAINT "AgentWorkCount_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "AgentReport" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "mediaId" BIGINT NOT NULL,
    "agent" TEXT NOT NULL,
    "task" TEXT NOT NULL DEFAULT '',
    "content" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" DATETIME,
    CONSTRAINT "AgentReport_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AgentReport_mediaId_agent_idx" ON "AgentReport"("mediaId", "agent");
