import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { db, type DbExecutor } from '../../db/db.js';
import {
  academicYears,
  classSubjects,
  classes,
  examinations,
  examClassConfigurations,
  examSubjectConfigurations,
  studentSubjectRegistrations,
  students,
  subjects,
  teacherSubjectAssignments,
  type ClassSubject,
  type SchoolClass,
} from '../../db/schema/index.js';

export function listClasses(
  schoolId: string,
  status?: 'ACTIVE' | 'ARCHIVED',
): Promise<SchoolClass[]> {
  const conditions = [eq(classes.schoolId, schoolId)];
  if (status) conditions.push(eq(classes.status, status));
  return db
    .select()
    .from(classes)
    .where(and(...conditions))
    .orderBy(asc(classes.level), asc(classes.name));
}

export async function findClass(schoolId: string, id: string): Promise<SchoolClass | null> {
  const [row] = await db
    .select()
    .from(classes)
    .where(and(eq(classes.schoolId, schoolId), eq(classes.id, id)))
    .limit(1);
  return row ?? null;
}

export async function insertClass(
  executor: DbExecutor,
  values: typeof classes.$inferInsert,
): Promise<SchoolClass> {
  const [row] = await executor.insert(classes).values(values).returning();
  if (!row) throw new Error('Failed to create class');
  return row;
}

export async function updateClass(
  executor: DbExecutor,
  schoolId: string,
  id: string,
  values: Partial<typeof classes.$inferInsert>,
): Promise<SchoolClass | null> {
  const [row] = await executor
    .update(classes)
    .set(values)
    .where(and(eq(classes.schoolId, schoolId), eq(classes.id, id)))
    .returning();
  return row ?? null;
}

export async function activeStudentCount(schoolId: string, classId: string): Promise<number> {
  const rows = await db
    .select({ id: students.id })
    .from(students)
    .innerJoin(
      academicYears,
      and(
        eq(academicYears.id, students.academicYearId),
        eq(academicYears.schoolId, students.schoolId),
      ),
    )
    .where(
      and(
        eq(students.schoolId, schoolId),
        eq(students.classId, classId),
        eq(students.status, 'ACTIVE'),
        ne(academicYears.status, 'CLOSED'),
      ),
    );
  return rows.length;
}

export interface ClassSubjectRow {
  id: string;
  academicYearId: string;
  classId: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  subjectStatus: 'ACTIVE' | 'ARCHIVED';
  isOptional: boolean;
  countInAggregate: boolean;
  displayOrder: number;
}

export function listClassSubjects(
  schoolId: string,
  classId: string,
  academicYearId: string,
): Promise<ClassSubjectRow[]> {
  return db
    .select({
      id: classSubjects.id,
      academicYearId: classSubjects.academicYearId,
      classId: classSubjects.classId,
      subjectId: subjects.id,
      subjectName: subjects.name,
      subjectCode: subjects.code,
      subjectStatus: subjects.status,
      isOptional: classSubjects.isOptional,
      countInAggregate: classSubjects.countInAggregate,
      displayOrder: classSubjects.displayOrder,
    })
    .from(classSubjects)
    .innerJoin(
      subjects,
      and(eq(subjects.id, classSubjects.subjectId), eq(subjects.schoolId, schoolId)),
    )
    .where(
      and(
        eq(classSubjects.schoolId, schoolId),
        eq(classSubjects.classId, classId),
        eq(classSubjects.academicYearId, academicYearId),
      ),
    )
    .orderBy(asc(classSubjects.displayOrder), asc(subjects.name));
}

/** Raw rows for one class/year, used to reconcile a whole curriculum in one call. */
export function listClassSubjectEntities(
  executor: DbExecutor,
  schoolId: string,
  classId: string,
  academicYearId: string,
): Promise<ClassSubject[]> {
  return executor
    .select()
    .from(classSubjects)
    .where(
      and(
        eq(classSubjects.schoolId, schoolId),
        eq(classSubjects.classId, classId),
        eq(classSubjects.academicYearId, academicYearId),
      ),
    )
    .orderBy(asc(classSubjects.displayOrder));
}

export async function insertClassSubjectsBatch(
  executor: DbExecutor,
  values: (typeof classSubjects.$inferInsert)[],
): Promise<ClassSubject[]> {
  if (values.length === 0) return [];
  return executor.insert(classSubjects).values(values).returning();
}

export async function deleteClassSubjectsByIds(
  executor: DbExecutor,
  schoolId: string,
  ids: string[],
): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await executor
    .delete(classSubjects)
    .where(and(eq(classSubjects.schoolId, schoolId), inArray(classSubjects.id, ids)))
    .returning({ id: classSubjects.id });
  return rows.length;
}

/** Exam subject configurations attached to the given class/year/subjects. */
export async function listExamSubjectConfigIds(
  executor: DbExecutor,
  schoolId: string,
  academicYearId: string,
  classId: string,
  subjectIds: string[],
): Promise<string[]> {
  if (subjectIds.length === 0) return [];
  const rows = await executor
    .select({ id: examSubjectConfigurations.id })
    .from(examSubjectConfigurations)
    .innerJoin(
      examClassConfigurations,
      and(
        eq(examClassConfigurations.schoolId, examSubjectConfigurations.schoolId),
        eq(examClassConfigurations.id, examSubjectConfigurations.examClassConfigurationId),
      ),
    )
    .innerJoin(
      examinations,
      and(
        eq(examinations.schoolId, examClassConfigurations.schoolId),
        eq(examinations.id, examClassConfigurations.examinationId),
      ),
    )
    .where(
      and(
        eq(examSubjectConfigurations.schoolId, schoolId),
        eq(examinations.academicYearId, academicYearId),
        eq(examClassConfigurations.classId, classId),
        inArray(examSubjectConfigurations.subjectId, subjectIds),
      ),
    );
  return rows.map((row) => row.id);
}

/** Clears student optional-subject choices before the class link is removed. */
export async function deleteStudentRegistrationsForClassSubjects(
  executor: DbExecutor,
  schoolId: string,
  academicYearId: string,
  classId: string,
  subjectIds: string[],
): Promise<number> {
  if (subjectIds.length === 0) return 0;
  const rows = await executor
    .delete(studentSubjectRegistrations)
    .where(
      and(
        eq(studentSubjectRegistrations.schoolId, schoolId),
        eq(studentSubjectRegistrations.academicYearId, academicYearId),
        eq(studentSubjectRegistrations.classId, classId),
        inArray(studentSubjectRegistrations.subjectId, subjectIds),
      ),
    )
    .returning({ id: studentSubjectRegistrations.id });
  return rows.length;
}

/** Clears teacher grants for a subject that is leaving the curriculum. */
export async function deleteTeacherAssignmentsForClassSubjects(
  executor: DbExecutor,
  schoolId: string,
  academicYearId: string,
  classId: string,
  subjectIds: string[],
): Promise<number> {
  if (subjectIds.length === 0) return 0;
  const rows = await executor
    .delete(teacherSubjectAssignments)
    .where(
      and(
        eq(teacherSubjectAssignments.schoolId, schoolId),
        eq(teacherSubjectAssignments.academicYearId, academicYearId),
        eq(teacherSubjectAssignments.classId, classId),
        inArray(teacherSubjectAssignments.subjectId, subjectIds),
      ),
    )
    .returning({ id: teacherSubjectAssignments.id });
  return rows.length;
}

export async function findClassSubject(
  schoolId: string,
  id: string,
): Promise<ClassSubject | null> {
  const [row] = await db
    .select()
    .from(classSubjects)
    .where(and(eq(classSubjects.schoolId, schoolId), eq(classSubjects.id, id)))
    .limit(1);
  return row ?? null;
}

export async function findClassSubjectPair(
  schoolId: string,
  academicYearId: string,
  classId: string,
  subjectId: string,
): Promise<ClassSubject | null> {
  const [row] = await db
    .select()
    .from(classSubjects)
    .where(
      and(
        eq(classSubjects.schoolId, schoolId),
        eq(classSubjects.academicYearId, academicYearId),
        eq(classSubjects.classId, classId),
        eq(classSubjects.subjectId, subjectId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function insertClassSubject(
  executor: DbExecutor,
  values: typeof classSubjects.$inferInsert,
): Promise<ClassSubject> {
  const [row] = await executor.insert(classSubjects).values(values).returning();
  if (!row) throw new Error('Failed to add class subject');
  return row;
}

export async function updateClassSubject(
  executor: DbExecutor,
  schoolId: string,
  id: string,
  values: Partial<typeof classSubjects.$inferInsert>,
): Promise<ClassSubject | null> {
  const [row] = await executor
    .update(classSubjects)
    .set(values)
    .where(and(eq(classSubjects.schoolId, schoolId), eq(classSubjects.id, id)))
    .returning();
  return row ?? null;
}

/**
 * Propagate the class-subject aggregate flag to exam subject snapshots so a
 * curriculum change is reflected in existing examination results.
 */
export async function syncExamSubjectCountInAggregate(
  executor: DbExecutor,
  schoolId: string,
  academicYearId: string,
  classId: string,
  subjectId: string,
  countInAggregate: boolean,
): Promise<number> {
  const configs = await executor
    .select({ id: examSubjectConfigurations.id })
    .from(examSubjectConfigurations)
    .innerJoin(
      examClassConfigurations,
      and(
        eq(examClassConfigurations.schoolId, examSubjectConfigurations.schoolId),
        eq(examClassConfigurations.id, examSubjectConfigurations.examClassConfigurationId),
      ),
    )
    .innerJoin(
      examinations,
      and(
        eq(examinations.schoolId, examClassConfigurations.schoolId),
        eq(examinations.id, examClassConfigurations.examinationId),
      ),
    )
    .where(
      and(
        eq(examSubjectConfigurations.schoolId, schoolId),
        eq(examinations.academicYearId, academicYearId),
        eq(examClassConfigurations.classId, classId),
        eq(examSubjectConfigurations.subjectId, subjectId),
      ),
    );
  if (configs.length === 0) return 0;
  await executor
    .update(examSubjectConfigurations)
    .set({ countInAggregate })
    .where(
      and(
        eq(examSubjectConfigurations.schoolId, schoolId),
        inArray(
          examSubjectConfigurations.id,
          configs.map((row) => row.id),
        ),
      ),
    );
  return configs.length;
}

export async function updateClassSubjectsBatch(
  executor: DbExecutor,
  schoolId: string,
  updates: Array<{
    id: string;
    isOptional: boolean;
    countInAggregate: boolean;
    displayOrder: number;
  }>,
): Promise<void> {
  if (updates.length === 0) return;
  const values = sql.join(
    updates.map(
      (update) =>
        sql`(${update.id}::uuid, ${update.isOptional}::boolean, ${update.countInAggregate}::boolean, ${update.displayOrder}::int)`,
    ),
    sql`, `,
  );
  await executor.execute(sql`
    UPDATE class_subjects AS c
    SET is_optional = v.is_optional,
        count_in_aggregate = v.count_in_aggregate,
        display_order = v.display_order
    FROM (VALUES ${values}) AS v(id, is_optional, count_in_aggregate, display_order)
    WHERE c.school_id = ${schoolId} AND c.id = v.id
  `);
}

/**
 * Propagate the class-subject aggregate flag to exam subject snapshots in one
 * statement when many curriculum rows change together.
 */
export async function syncExamSubjectCountInAggregateBatch(
  executor: DbExecutor,
  schoolId: string,
  updates: Array<{
    academicYearId: string;
    classId: string;
    subjectId: string;
    countInAggregate: boolean;
  }>,
): Promise<void> {
  if (updates.length === 0) return;
  const values = sql.join(
    updates.map(
      (update) =>
        sql`(${update.academicYearId}::uuid, ${update.classId}::uuid, ${update.subjectId}::uuid, ${update.countInAggregate}::boolean)`,
    ),
    sql`, `,
  );
  await executor.execute(sql`
    UPDATE exam_subject_configurations AS c
    SET count_in_aggregate = v.count_in_aggregate
    FROM (VALUES ${values}) AS v(academic_year_id, class_id, subject_id, count_in_aggregate)
    WHERE c.school_id = ${schoolId}
      AND EXISTS (
        SELECT 1
        FROM exam_class_configurations AS cc
        INNER JOIN examinations AS e
          ON e.school_id = cc.school_id AND e.id = cc.examination_id
        WHERE cc.school_id = c.school_id
          AND cc.id = c.exam_class_configuration_id
          AND cc.class_id = v.class_id
          AND e.academic_year_id = v.academic_year_id
      )
      AND c.subject_id = v.subject_id
  `);
}

export async function deleteClassSubject(
  executor: DbExecutor,
  schoolId: string,
  id: string,
): Promise<boolean> {
  const rows = await executor
    .delete(classSubjects)
    .where(and(eq(classSubjects.schoolId, schoolId), eq(classSubjects.id, id)))
    .returning({ id: classSubjects.id });
  return rows.length > 0;
}

