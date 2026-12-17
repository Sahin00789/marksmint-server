import 'dotenv/config';
import postgres from 'postgres';

const sql = postgres(process.env.DATABASE_URL);

const schools = await sql`select id, name, slug, created_at from schools order by created_at desc limit 10`;
console.log('SCHOOLS:');
console.table(schools);

const exams = await sql`
  select e.id, e.school_id, e.name, e.status, e.academic_year_id, e.created_at
  from examinations e
  order by e.created_at desc
  limit 20
`;
console.log('EXAMS:');
console.table(exams);

const pubs = await sql`
  select id, school_id, publication_type, examination_id, status, current_version, current_snapshot_version_id, last_published_at
  from result_publications
  order by id desc
  limit 20
`;
console.log('PUBLICATIONS:');
console.table(pubs);

const versions = await sql`
  select id, school_id, publication_id, version, status, total_students, generated_at, checksum
  from result_snapshot_versions
  order by generated_at desc
  limit 20
`;
console.log('VERSIONS:');
console.table(versions);

await sql.end();
