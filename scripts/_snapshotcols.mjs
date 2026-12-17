import 'dotenv/config';
import postgres from 'postgres';
const sql = postgres(process.env.DATABASE_URL);
const cols = await sql`select column_name, data_type from information_schema.columns where table_name = 'published_result_snapshots' order by ordinal_position`;
console.table(cols);
await sql.end();
