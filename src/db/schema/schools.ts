import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { schoolStatusEnum } from './enums.js';

/** Field whitelist for public result pages. */
export interface PublicDisclosure {
  showSubjectMarks: boolean;
  showComponents: boolean;
  showGrade: boolean;
  showRank: boolean;
  showResultStatus: boolean;
  showPublicationDate: boolean;
  showSchoolLogo: boolean;
  notice: string | null;
}

/**
 * Tenant root. A school owns every other tenant-scoped row through the
 * composite `(school_id, id)` foreign-key pattern (`03_DATABASE.md` §4).
 */
export const schools = pgTable(
  'schools',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    motto: text('motto'),
    /** Optional display-only identity label; not a branch management entity. */
    branchName: varchar('branch_name', { length: 120 }),
    logoKey: text('logo_key'),
    /** Cloudinary URL for new uploads; older rows may still hold a data URL. */
    logoDataUrl: text('logo_data_url'),
    logoPublicId: text('logo_public_id'),
    trustName: text('trust_name'),
    affiliatedBoard: text('affiliated_board'),
    registrationNumber: text('registration_number'),
    udiseCode: text('udise_code'),
    addressLine1: text('address_line1'),
    addressLine2: text('address_line2'),
    city: text('city'),
    district: text('district'),
    block: text('block'),
    state: text('state'),
    postalCode: text('postal_code'),
    country: text('country'),
    phone: text('phone'),
    email: text('email'),
    website: text('website'),
    timezone: text('timezone').notNull().default('UTC'),
    status: schoolStatusEnum('status').notNull().default('ACTIVE'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('schools_slug_uq').on(t.slug),
    // Same name is allowed only when a branch name is present; the (name, branch)
    // pair must then be unique. Without a branch the name itself must be unique,
    // because nothing else can tell two same-named schools apart.
    uniqueIndex('schools_name_branch_uq')
      .on(sql`lower(btrim(${t.name}))`, sql`lower(btrim(${t.branchName}))`)
      .where(sql`${t.branchName} is not null and btrim(${t.branchName}) <> ''`),
    uniqueIndex('schools_name_nobranch_uq')
      .on(sql`lower(btrim(${t.name}))`)
      .where(sql`${t.branchName} is null or btrim(${t.branchName}) = ''`),
    index('schools_status_idx').on(t.status),
    check('schools_name_len', sql`char_length(${t.name}) between 2 and 160`),
    check('schools_slug_regex', sql`${t.slug} ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'`),
    check('schools_email_lower', sql`${t.email} is null or ${t.email} = lower(${t.email})`),
  ],
);

export type School = typeof schools.$inferSelect;
export type NewSchool = typeof schools.$inferInsert;
