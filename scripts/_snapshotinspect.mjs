import 'dotenv/config';
import postgres from 'postgres';
const sql = postgres(process.env.DATABASE_URL);
const rows = await sql`
  select s.student_name, s.roll_number, s.subject_results, s.total_obtained, s.total_full
  from published_result_snapshots s
  where s.snapshot_version_id = '0537fec5-f653-4527-95e7-4954273bb6cc'
`;
for (const r of rows) {
  console.log(r.student_name, r.roll_number, r.total_obtained, r.total_full);
  console.log(JSON.stringify(r.subject_results, null, 2));
}
await sql.end();
