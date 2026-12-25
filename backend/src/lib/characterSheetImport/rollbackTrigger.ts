export type CharacterSheetTestDatabaseProvider = 'postgresql' | 'sqlite';

export function characterFieldRollbackTriggerStatements(
  provider: CharacterSheetTestDatabaseProvider,
  triggerName: string,
): { create: string[]; drop: string[] } {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(triggerName)) throw new Error('Invalid test trigger name.');
  if (provider === 'sqlite') return {
    create: [`CREATE TRIGGER "${triggerName}" BEFORE INSERT ON "CharacterField" BEGIN SELECT RAISE(ABORT, 'forced character field failure'); END`],
    drop: [`DROP TRIGGER IF EXISTS "${triggerName}"`],
  };
  return {
    create: [
      `CREATE FUNCTION "${triggerName}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced character field failure'; END; $$`,
      `CREATE TRIGGER "${triggerName}" BEFORE INSERT ON "CharacterField" FOR EACH ROW EXECUTE FUNCTION "${triggerName}"()`,
    ],
    drop: [
      `DROP TRIGGER IF EXISTS "${triggerName}" ON "CharacterField"`,
      `DROP FUNCTION IF EXISTS "${triggerName}"()`,
    ],
  };
}
