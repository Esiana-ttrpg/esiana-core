/**
 * Normalize committed Postgres schema.prisma for SQLite generate / local swap.
 *
 * - provider postgresql → sqlite
 * - Unsupported("tsvector")? → String? (vectors unused on SQLite)
 * - strip `, type: Gin` from @@index (SQLite has no GIN)
 */
export function normalizeSchemaPrismaForSqlite(schema) {
  return schema
    .replaceAll('provider = "postgresql"', 'provider = "sqlite"')
    // Prisma's PostgreSQL JSON defaults are emitted as raw objects (for
    // example JSONB DEFAULT {}) by the SQLite schema engine. SQLite requires
    // a scalar SQL default, so preserve the JSON value as its quoted text
    // representation while retaining the Json field type in Prisma.
    .replace(/(\bJson\??\s+[^\n]*?)@default\("(\{\}|\[\])"\)/g, (_match, field, json) => `${field}@default(dbgenerated("'${json}'"))`)
    .replaceAll('Unsupported("tsvector")?', 'String?')
    .replaceAll(', type: Gin', '');
}

/**
 * Normalize committed Postgres migration SQL for SQLite migrate deploy.
 *
 * - TIMESTAMP(3) → DATETIME
 * - JSONB → TEXT
 * - tsvector → TEXT
 * - drop CREATE INDEX … USING GIN statements
 * - drop ALTER TABLE … ADD CONSTRAINT (SQLite cannot add FKs after create;
 *   dual-engine migrations must declare FKs inline in CREATE TABLE)
 */
export function normalizeMigrationSqlForSqlite(sql) {
  return sql
    .replaceAll('TIMESTAMP(3)', 'DATETIME')
    .replaceAll('JSONB', 'TEXT')
    .replaceAll('tsvector', 'TEXT')
    .replace(
      /^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\b[^;]*\bUSING\s+GIN\b[^;]*;\s*$/gim,
      '',
    )
    .replace(
      /^\s*ALTER\s+TABLE\s+"[^"]+"\s+ADD\s+CONSTRAINT\b[^;]*;\s*$/gim,
      '',
    );
}
