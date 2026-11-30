import { asc, sql, type SQL, type SQLWrapper } from 'drizzle-orm';

/**
 * Roll numbers are stored as text, so a plain ASC sorts "10" before "2".
 * Sort numeric rolls by their value, then alphanumeric rolls, then blanks.
 * Pass a name column as a final tie-breaker for students with equal rolls.
 */
export function orderByRollNumber(rollNumber: SQLWrapper, name?: SQLWrapper): SQL[] {
  const numericRoll = sql`case when ${rollNumber} ~ '^[0-9]+$' then ${rollNumber}::numeric end`;
  const order = [
    sql`case
      when ${rollNumber} is null or btrim(${rollNumber}) = '' then 2
      when ${numericRoll} is null then 1
      else 0
    end`,
    numericRoll,
    asc(rollNumber),
  ];
  if (name) order.push(asc(name));
  return order;
}
