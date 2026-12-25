import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { characterFieldRollbackTriggerStatements } from './rollbackTrigger.js';

test('SQLite character field rollback trigger aborts inserts and always has supported cleanup SQL', () => {
  const db = new Database(':memory:');
  try {
    db.exec('CREATE TABLE "CharacterField" (id TEXT PRIMARY KEY)');
    const statements = characterFieldRollbackTriggerStatements('sqlite', 'sheet_rollback_test');
    for (const statement of statements.create) db.exec(statement);
    assert.throws(() => db.prepare('INSERT INTO "CharacterField" (id) VALUES (?)').run('blocked'), /forced character field failure/);
    for (const statement of statements.drop) db.exec(statement);
    assert.doesNotThrow(() => db.prepare('INSERT INTO "CharacterField" (id) VALUES (?)').run('allowed'));
  } finally { db.close(); }
});

test('rollback trigger SQL is selected by provider and rejects unsafe identifiers', () => {
  const postgres = characterFieldRollbackTriggerStatements('postgresql', 'sheet_rollback_test');
  assert.equal(postgres.create.length, 2);
  assert.match(postgres.create[0]!, /LANGUAGE plpgsql/);
  assert.match(postgres.drop[0]!, /ON "CharacterField"/);
  assert.throws(() => characterFieldRollbackTriggerStatements('sqlite', 'bad"; DROP TABLE x;--'), /Invalid test trigger name/);
});
