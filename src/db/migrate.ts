/**
 * Minimal, deterministic SQL migration runner.
 *
 * Why not `drizzle-kit migrate`? The project needs hand-authored SQL for
 * trigger functions, exclusion constraints and extension setup alongside the
 * generated table DDL. This runner applies every `drizzle/*.sql` file in
 * lexicographic order inside a transaction and records a content hash, so an
 * edited, already-applied migration is detected instead of silently skipped.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sqlClient } from './db.js';

const migrationsDir = fileURLToPath(new URL('../../drizzle', import.meta.url));

interface AppliedRow {
  name: string;
  hash: string;
}

async function ensureTable(): Promise<void> {
  await sqlClient`
    create table if not exists schema_migrations (
      name text primary key,
      hash text not null,
      applied_at timestamptz not null default now()
    )
  `;
}

async function loadApplied(): Promise<Map<string, string>> {
  const rows = await sqlClient<AppliedRow[]>`select name, hash from schema_migrations order by name`;
  return new Map(rows.map((row) => [row.name, row.hash]));
}

export function hashSql(contents: string): string {
  return createHash('sha256').update(contents).digest('hex');
}

export async function runMigrations(): Promise<{ applied: string[]; skipped: string[] }> {
  await ensureTable();
  const applied = await loadApplied();

  const files = (await readdir(migrationsDir))
    .filter((file) => file.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const appliedNow: string[] = [];
  const skipped: string[] = [];

  for (const file of files) {
    const contents = await readFile(join(migrationsDir, file), 'utf8');
    const hash = hashSql(contents);
    const previous = applied.get(file);

    if (previous !== undefined) {
      if (previous !== hash) {
        throw new Error(
          `Migration ${file} changed after being applied. Create a new migration instead of editing history.`,
        );
      }
      skipped.push(file);
      continue;
    }

    await sqlClient.begin(async (tx) => {
      await tx.unsafe(contents);
      await tx`insert into schema_migrations (name, hash) values (${file}, ${hash})`;
    });
    appliedNow.push(file);
  }

  return { applied: appliedNow, skipped };
}
