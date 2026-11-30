import { and, eq, sql } from 'drizzle-orm';
import { db } from '../../db/db.js';
import { orderByRollNumber } from '../../shared/sorting.js';
import {
  academicYears,
  classes,
  examinations,
  publishedResultSnapshots,
  resultPublications,
  resultSnapshotVersions,
  schools,
} from '../../db/schema/index.js';

/** Printable sheets read only published, active snapshot versions — never live marks. */
export async function findActivePublication(
  schoolId: string,
  input: {
    academicYearId: string;
    classId: string;
    examinationId: string | null;
  },
) {
  const conditions = [
    eq(resultPublications.schoolId, schoolId),
    eq(resultPublications.academicYearId, input.academicYearId),
    eq(resultPublications.classId, input.classId),
    eq(resultPublications.publicationType, input.examinationId ? 'EXAM_CLASS' : 'OVERALL_CLASS'),
    eq(resultPublications.status, 'PUBLISHED'),
    eq(resultSnapshotVersions.status, 'ACTIVE'),
  ];
  if (input.examinationId) {
    conditions.push(eq(resultPublications.examinationId, input.examinationId));
  } else {
    conditions.push(sql`${resultPublications.examinationId} is null`);
  }

  const [row] = await db
    .select({
      publication: resultPublications,
      version: resultSnapshotVersions,
      className: classes.name,
      academicYearName: academicYears.name,
      examName: examinations.name,
      udiseCode: schools.udiseCode,
    })
    .from(resultPublications)
    .innerJoin(
      resultSnapshotVersions,
      and(
        eq(resultSnapshotVersions.schoolId, resultPublications.schoolId),
        eq(resultSnapshotVersions.id, resultPublications.currentSnapshotVersionId),
      ),
    )
    .innerJoin(
      classes,
      and(eq(classes.schoolId, resultPublications.schoolId), eq(classes.id, resultPublications.classId)),
    )
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.schoolId, resultPublications.schoolId),
        eq(academicYears.id, resultPublications.academicYearId),
      ),
    )
    .leftJoin(
      examinations,
      and(
        eq(examinations.schoolId, resultPublications.schoolId),
        eq(examinations.id, resultPublications.examinationId),
      ),
    )
    .leftJoin(schools, eq(schools.id, resultPublications.schoolId))
    .where(and(...conditions))
    .limit(1);
  return row ?? null;
}

export async function listSnapshotRows(schoolId: string, snapshotVersionId: string) {
  return db
    .select()
    .from(publishedResultSnapshots)
    .where(
      and(
        eq(publishedResultSnapshots.schoolId, schoolId),
        eq(publishedResultSnapshots.snapshotVersionId, snapshotVersionId),
      ),
    )
    .orderBy(
      ...orderByRollNumber(publishedResultSnapshots.rollNumber, publishedResultSnapshots.studentName),
    );
}
