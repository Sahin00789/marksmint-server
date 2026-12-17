import 'dotenv/config';
import postgres from 'postgres';

const sql = postgres(process.env.DATABASE_URL);
const migrations = await sql`select name from schema_migrations order by name`;
console.log('MIGRATIONS:');
console.log(migrations.map((r) => r.name).join('\n'));

const constraints = await sql`
  select conname, pg_get_constraintdef(oid) as def
  from pg_constraint
  where conrelid = 'published_result_snapshots'::regclass
  order by conname
`;
console.log('\nPUBLISHED_RESULT_SNAPSHOTS CONSTRAINTS:');
for (const row of constraints) console.log(row.conname, '=>', row.def);

await sql.end();
