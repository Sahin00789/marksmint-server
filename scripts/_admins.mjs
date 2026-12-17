import 'dotenv/config';
import postgres from 'postgres';

const sql = postgres(process.env.DATABASE_URL);
const cols = await sql`
  select column_name from information_schema.columns
  where table_name = 'users' order by ordinal_position
`;
console.log(cols.map((c) => c.column_name).join(', '));
const rows = await sql`
  select id, school_id, email, role, status, email_verified_at
  from users
  where school_id in (
    'f40c2cab-2fbc-45a0-a557-a3e0ad1e2a0c',
    '77921569-5160-4e15-b82a-74f1ec85f05b'
  )
  and role = 'SCHOOL_ADMIN'
`;
console.table(rows);
await sql.end();
