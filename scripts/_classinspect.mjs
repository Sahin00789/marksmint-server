import 'dotenv/config';
import postgres from 'postgres';
const sql = postgres(process.env.DATABASE_URL);
const rows = await sql`
  select s.snapshot_version_id, s.class_id, c.name as class_name, count(*)::int as students
  from published_result_snapshots s
  left join classes c on c.id = s.class_id
  group by s.snapshot_version_id, s.class_id, c.name
  order by s.snapshot_version_id
`;
console.table(rows);
const pubs = await sql`
  select p.id, p.publication_type, p.class_id, p.examination_id, p.status, count(s.id)::int as rows, count(distinct s.class_id)::int as classes
  from result_publications p
  left join published_result_snapshots s on s.publication_id = p.id
  group by p.id
  having count(s.id) > 0
`;
console.table(pubs);
await sql.end();
