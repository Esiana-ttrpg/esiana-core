ALTER TABLE "Campaign" ADD COLUMN "backupSnapshotGeneration" INTEGER NOT NULL DEFAULT 0;
CREATE TABLE "CampaignBackupBaseline" (
  "campaignId" TEXT NOT NULL PRIMARY KEY,
  "exportId" TEXT NOT NULL,
  "chainId" TEXT NOT NULL,
  "exportedAt" TIMESTAMP NOT NULL,
  "snapshotGeneration" INTEGER NOT NULL,
  "fingerprints" JSONB NOT NULL,
  CONSTRAINT "CampaignBackupBaseline_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
