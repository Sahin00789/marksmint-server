import { runMigrations } from './migrate.js';
import { sqlClient } from './db.js';

runMigrations()
  .then(({ applied, skipped }) => {
    // eslint-disable-next-line no-console
    console.log(
      `Migrations complete. applied=${applied.length} skipped=${skipped.length}` +
        (applied.length ? `\n  ${applied.join('\n  ')}` : ''),
    );
  })
  .catch((error) => {
    // eslint-disable-next-line no-console
    console.error('Migration failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sqlClient.end({ timeout: 5 });
  });
