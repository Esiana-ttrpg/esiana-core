/**
 * Unit tests for Postgres→SQLite schema/migration normalizers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeMigrationSqlForSqlite,
  normalizeSchemaPrismaForSqlite,
} from '../../../../prisma/scripts/sqliteSchema.mjs';

test('normalizeSchemaPrismaForSqlite swaps provider and strips tsvector/Gin', () => {
  const input = `
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}
model SearchIndexDocument {
  partyVector    Unsupported("tsvector")?
  elevatedVector Unsupported("tsvector")?
  @@index([partyVector], type: Gin)
  @@index([elevatedVector], type: Gin)
}
`;
  const out = normalizeSchemaPrismaForSqlite(input);
  assert.match(out, /provider = "sqlite"/);
  assert.doesNotMatch(out, /postgresql/);
  assert.doesNotMatch(out, /Unsupported\("tsvector"\)/);
  assert.match(out, /partyVector\s+String\?/);
  assert.doesNotMatch(out, /type:\s*Gin/);
  assert.match(out, /@@index\(\[partyVector\]\)/);
});

test('normalizeSchemaPrismaForSqlite preserves JSON types and quotes object and array defaults', () => {
  const input = `datasource db { provider = "postgresql" }\nmodel Preferences { prefs Json @default("{}") scopes Json @default("[]") }`;
  const out = normalizeSchemaPrismaForSqlite(input);
  assert.match(out, /prefs Json @default\(dbgenerated\("'\{\}'"\)\)/);
  assert.match(out, /scopes Json @default\(dbgenerated\("'\[\]'"\)\)/);
  assert.doesNotMatch(out, /prefs Json @default\("\{\}"\)/);
  assert.doesNotMatch(out, /scopes Json @default\("\[\]"\)/);
});

test('normalizeMigrationSqlForSqlite rewrites types and drops GIN indexes', () => {
  const sql = `
CREATE TABLE "SearchIndexDocument" (
  "sourceUpdatedAt" TIMESTAMP(3) NOT NULL,
  "meta" JSONB NOT NULL DEFAULT '{}',
  "partyVector" tsvector,
  "elevatedVector" tsvector
);
CREATE INDEX "SearchIndexDocument_partyVector_idx" ON "SearchIndexDocument" USING GIN ("partyVector");
CREATE INDEX "SearchIndexDocument_campaignId_typeKey_idx" ON "SearchIndexDocument"("campaignId", "typeKey");
`;
  const out = normalizeMigrationSqlForSqlite(sql);
  assert.match(out, /DATETIME/);
  assert.doesNotMatch(out, /TIMESTAMP\(3\)/);
  assert.match(out, /TEXT/);
  assert.doesNotMatch(out, /JSONB/);
  assert.match(out, /"meta" TEXT NOT NULL DEFAULT '\{\}'/);
  assert.doesNotMatch(out, /\btsvector\b/);
  assert.doesNotMatch(out, /USING\s+GIN/i);
  assert.match(out, /SearchIndexDocument_campaignId_typeKey_idx/);
  assert.doesNotMatch(out, /SearchIndexDocument_partyVector_idx/);
});

test('normalizeMigrationSqlForSqlite drops ALTER TABLE ADD CONSTRAINT', () => {
  const sql = `
CREATE TABLE "UserAsset" (
  "id" TEXT NOT NULL,
  CONSTRAINT "UserAsset_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "UserAsset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "UserAsset" ADD CONSTRAINT "UserAsset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "UserAsset_userId_idx" ON "UserAsset"("userId");
`;
  const out = normalizeMigrationSqlForSqlite(sql);
  assert.doesNotMatch(out, /ALTER\s+TABLE/i);
  assert.match(out, /UserAsset_userId_fkey/);
  assert.match(out, /UserAsset_userId_idx/);
});
