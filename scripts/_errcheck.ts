import 'dotenv/config';
import { sql } from 'drizzle-orm';
import { db, closeDatabase } from '../src/db/db.js';

try {
  await db.execute(sql`select 1 / 0 as boom`);
} catch (error) {
  console.log('constructor:', error?.constructor?.name);
  console.log('name:', error?.name);
  console.log('code:', error?.code);
  console.log('message:', error?.message?.split('\n')[0]);
  console.log('cause ctor:', error?.cause?.constructor?.name);
  console.log('cause code:', error?.cause?.code);
  console.log('cause message:', error?.cause?.message);
}

await closeDatabase();
