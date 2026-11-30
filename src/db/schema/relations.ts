import { relations } from 'drizzle-orm';
import { academicYears } from './academic-years.js';
import { classes, classSubjects, subjects } from './classes.js';
import {
  assessmentComponents,
  examClassConfigurations,
  examSubjectConfigurations,
  examTeacherAssignments,
  examinations,
  marksSheets,
  studentMarkComponents,
  studentMarks,
} from './examinations.js';

import { gradingSchemeBands, gradingSchemes } from './grading.js';
import { resultSnapshotSources } from './result-snapshot-sources.js';
import {
  publishedResultSnapshots,
  resultDownloadTokens,
  resultPublications,
  resultSnapshotClassSummaries,
  resultSnapshotSubjectStatistics,
  resultSnapshotVersions,
} from './results.js';
import { schoolSettings } from './school-settings.js';
import { schools } from './schools.js';
import { authTokens, userSessions } from './sessions.js';
import { studentSubjectRegistrations } from './student-subject-registrations.js';
import { students } from './students.js';
import { users } from './users.js';
import { teacherSubjectAssignments } from './assignments.js';

export const schoolsRelations = relations(schools, ({ many, one }) => ({
  settings: one(schoolSettings, {
    fields: [schools.id],
    references: [schoolSettings.schoolId],
  }),
  users: many(users),
  academicYears: many(academicYears),
  classes: many(classes),
  subjects: many(subjects),
  students: many(students),
  gradingSchemes: many(gradingSchemes),
  teacherSubjectAssignments: many(teacherSubjectAssignments),
  examinations: many(examinations),
}));

export const schoolSettingsRelations = relations(schoolSettings, ({ one }) => ({
  school: one(schools, {
    fields: [schoolSettings.schoolId],
    references: [schools.id],
  }),
  updatedBy: one(users, {
    fields: [schoolSettings.schoolId, schoolSettings.updatedBy],
    references: [users.schoolId, users.id],
    relationName: 'school_settings_updated_by',
  }),
}));

export const usersRelations = relations(users, ({ many, one }) => ({
  school: one(schools, {
    fields: [users.schoolId],
    references: [schools.id],
  }),
  sessions: many(userSessions),
  authTokens: many(authTokens),
  schoolSettingsUpdated: many(schoolSettings, {
    relationName: 'school_settings_updated_by',
  }),
}));

export const userSessionsRelations = relations(userSessions, ({ many, one }) => ({
  user: one(users, {
    fields: [userSessions.schoolId, userSessions.userId],
    references: [users.schoolId, users.id],
  }),
  rotatedFromSession: one(userSessions, {
    fields: [userSessions.schoolId, userSessions.rotatedFromId],
    references: [userSessions.schoolId, userSessions.id],
    relationName: 'user_sessions_rotation',
  }),
  childSessions: many(userSessions, { relationName: 'user_sessions_rotation' }),
}));

export const authTokensRelations = relations(authTokens, ({ one }) => ({
  user: one(users, {
    fields: [authTokens.schoolId, authTokens.userId],
    references: [users.schoolId, users.id],
  }),
}));

export const academicYearsRelations = relations(academicYears, ({ many, one }) => ({
  school: one(schools, {
    fields: [academicYears.schoolId],
    references: [schools.id],
  }),
  createdBy: one(users, {
    fields: [academicYears.schoolId, academicYears.createdBy],
    references: [users.schoolId, users.id],
    relationName: 'academic_years_created_by',
  }),
  activatedBy: one(users, {
    fields: [academicYears.schoolId, academicYears.activatedBy],
    references: [users.schoolId, users.id],
    relationName: 'academic_years_activated_by',
  }),
  closedBy: one(users, {
    fields: [academicYears.schoolId, academicYears.closedBy],
    references: [users.schoolId, users.id],
    relationName: 'academic_years_closed_by',
  }),
  classSubjects: many(classSubjects),
  students: many(students),
  examinations: many(examinations),
  resultPublications: many(resultPublications),
}));

export const gradingSchemesRelations = relations(gradingSchemes, ({ many, one }) => ({
  school: one(schools, {
    fields: [gradingSchemes.schoolId],
    references: [schools.id],
  }),
  supersedes: one(gradingSchemes, {
    fields: [gradingSchemes.schoolId, gradingSchemes.supersedesId],
    references: [gradingSchemes.schoolId, gradingSchemes.id],
    relationName: 'grading_schemes_supersedes',
  }),
  supersededBy: many(gradingSchemes, { relationName: 'grading_schemes_supersedes' }),
  createdBy: one(users, {
    fields: [gradingSchemes.schoolId, gradingSchemes.createdBy],
    references: [users.schoolId, users.id],
    relationName: 'grading_schemes_created_by',
  }),
  bands: many(gradingSchemeBands),
  examSubjectConfigurations: many(examSubjectConfigurations),
}));

export const gradingSchemeBandsRelations = relations(gradingSchemeBands, ({ one }) => ({
  scheme: one(gradingSchemes, {
    fields: [gradingSchemeBands.schoolId, gradingSchemeBands.gradingSchemeId],
    references: [gradingSchemes.schoolId, gradingSchemes.id],
  }),
}));

export const classesRelations = relations(classes, ({ many, one }) => ({
  school: one(schools, {
    fields: [classes.schoolId],
    references: [schools.id],
  }),
  createdBy: one(users, {
    fields: [classes.schoolId, classes.createdBy],
    references: [users.schoolId, users.id],
    relationName: 'classes_created_by',
  }),
  classSubjects: many(classSubjects),
  students: many(students),
  teacherSubjectAssignments: many(teacherSubjectAssignments),
  examClassConfigurations: many(examClassConfigurations),
  resultPublications: many(resultPublications),
  publishedResultSnapshots: many(publishedResultSnapshots),
  snapshotClassSummaries: many(resultSnapshotClassSummaries),
  snapshotSubjectStatistics: many(resultSnapshotSubjectStatistics),
}));

export const subjectsRelations = relations(subjects, ({ many, one }) => ({
  school: one(schools, {
    fields: [subjects.schoolId],
    references: [schools.id],
  }),
  createdBy: one(users, {
    fields: [subjects.schoolId, subjects.createdBy],
    references: [users.schoolId, users.id],
    relationName: 'subjects_created_by',
  }),
  classSubjects: many(classSubjects),
  registrations: many(studentSubjectRegistrations),
  teacherSubjectAssignments: many(teacherSubjectAssignments),
  examSubjectConfigurations: many(examSubjectConfigurations),
  snapshotSubjectStatistics: many(resultSnapshotSubjectStatistics),
}));

export const classSubjectsRelations = relations(classSubjects, ({ one }) => ({
  academicYear: one(academicYears, {
    fields: [classSubjects.schoolId, classSubjects.academicYearId],
    references: [academicYears.schoolId, academicYears.id],
  }),
  class: one(classes, {
    fields: [classSubjects.schoolId, classSubjects.classId],
    references: [classes.schoolId, classes.id],
  }),
  subject: one(subjects, {
    fields: [classSubjects.schoolId, classSubjects.subjectId],
    references: [subjects.schoolId, subjects.id],
  }),
  createdBy: one(users, {
    fields: [classSubjects.schoolId, classSubjects.createdBy],
    references: [users.schoolId, users.id],
    relationName: 'class_subjects_created_by',
  }),
}));

export const studentsRelations = relations(students, ({ many, one }) => ({
  school: one(schools, {
    fields: [students.schoolId],
    references: [schools.id],
  }),
  academicYear: one(academicYears, {
    fields: [students.schoolId, students.academicYearId],
    references: [academicYears.schoolId, academicYears.id],
  }),
  class: one(classes, {
    fields: [students.schoolId, students.classId],
    references: [classes.schoolId, classes.id],
  }),
  createdBy: one(users, {
    fields: [students.schoolId, students.createdBy],
    references: [users.schoolId, users.id],
    relationName: 'students_created_by',
  }),
  subjectRegistrations: many(studentSubjectRegistrations),
  marks: many(studentMarks),
  publishedResults: many(publishedResultSnapshots),
}));

export const studentSubjectRegistrationsRelations = relations(
  studentSubjectRegistrations,
  ({ one }) => ({
    student: one(students, {
      fields: [studentSubjectRegistrations.schoolId, studentSubjectRegistrations.studentId],
      references: [students.schoolId, students.id],
    }),
    academicYear: one(academicYears, {
      fields: [
        studentSubjectRegistrations.schoolId,
        studentSubjectRegistrations.academicYearId,
      ],
      references: [academicYears.schoolId, academicYears.id],
    }),
    class: one(classes, {
      fields: [studentSubjectRegistrations.schoolId, studentSubjectRegistrations.classId],
      references: [classes.schoolId, classes.id],
    }),
    subject: one(subjects, {
      fields: [studentSubjectRegistrations.schoolId, studentSubjectRegistrations.subjectId],
      references: [subjects.schoolId, subjects.id],
    }),
    createdBy: one(users, {
      fields: [studentSubjectRegistrations.schoolId, studentSubjectRegistrations.createdBy],
      references: [users.schoolId, users.id],
      relationName: 'student_subject_registrations_created_by',
    }),
  }),
);

export const teacherSubjectAssignmentsRelations = relations(
  teacherSubjectAssignments,
  ({ one }) => ({
    academicYear: one(academicYears, {
      fields: [teacherSubjectAssignments.schoolId, teacherSubjectAssignments.academicYearId],
      references: [academicYears.schoolId, academicYears.id],
    }),
    teacher: one(users, {
      fields: [teacherSubjectAssignments.schoolId, teacherSubjectAssignments.teacherId],
      references: [users.schoolId, users.id],
      relationName: 'teacher_subject_assignments_teacher',
    }),
    class: one(classes, {
      fields: [teacherSubjectAssignments.schoolId, teacherSubjectAssignments.classId],
      references: [classes.schoolId, classes.id],
    }),
    subject: one(subjects, {
      fields: [teacherSubjectAssignments.schoolId, teacherSubjectAssignments.subjectId],
      references: [subjects.schoolId, subjects.id],
    }),
    assignedBy: one(users, {
      fields: [teacherSubjectAssignments.schoolId, teacherSubjectAssignments.assignedBy],
      references: [users.schoolId, users.id],
      relationName: 'teacher_subject_assignments_assigned_by',
    }),
    revokedBy: one(users, {
      fields: [teacherSubjectAssignments.schoolId, teacherSubjectAssignments.revokedBy],
      references: [users.schoolId, users.id],
      relationName: 'teacher_subject_assignments_revoked_by',
    }),
  }),
);

export const examinationsRelations = relations(examinations, ({ many, one }) => ({
  school: one(schools, {
    fields: [examinations.schoolId],
    references: [schools.id],
  }),
  academicYear: one(academicYears, {
    fields: [examinations.schoolId, examinations.academicYearId],
    references: [academicYears.schoolId, academicYears.id],
  }),
  createdBy: one(users, {
    fields: [examinations.schoolId, examinations.createdBy],
    references: [users.schoolId, users.id],
    relationName: 'examinations_created_by',
  }),
  classConfigurations: many(examClassConfigurations),
  publications: many(resultPublications),
  snapshotSubjectStatistics: many(resultSnapshotSubjectStatistics),
  snapshotSources: many(resultSnapshotSources),
}));

export const examClassConfigurationsRelations = relations(
  examClassConfigurations,
  ({ many, one }) => ({
    examination: one(examinations, {
      fields: [examClassConfigurations.schoolId, examClassConfigurations.examinationId],
      references: [examinations.schoolId, examinations.id],
    }),
    class: one(classes, {
      fields: [examClassConfigurations.schoolId, examClassConfigurations.classId],
      references: [classes.schoolId, classes.id],
    }),
    subjectConfigurations: many(examSubjectConfigurations),
  }),
);

export const examSubjectConfigurationsRelations = relations(
  examSubjectConfigurations,
  ({ many, one }) => ({
    classConfiguration: one(examClassConfigurations, {
      fields: [
        examSubjectConfigurations.schoolId,
        examSubjectConfigurations.examClassConfigurationId,
      ],
      references: [examClassConfigurations.schoolId, examClassConfigurations.id],
    }),
    subject: one(subjects, {
      fields: [examSubjectConfigurations.schoolId, examSubjectConfigurations.subjectId],
      references: [subjects.schoolId, subjects.id],
    }),
    gradingScheme: one(gradingSchemes, {
      fields: [examSubjectConfigurations.schoolId, examSubjectConfigurations.gradingSchemeId],
      references: [gradingSchemes.schoolId, gradingSchemes.id],
    }),
    assignedTeacher: one(users, {
      fields: [examSubjectConfigurations.schoolId, examSubjectConfigurations.assignedTeacherId],
      references: [users.schoolId, users.id],
      relationName: 'exam_subject_configurations_assigned_teacher',
    }),
    createdBy: one(users, {
      fields: [examSubjectConfigurations.schoolId, examSubjectConfigurations.createdBy],
      references: [users.schoolId, users.id],
      relationName: 'exam_subject_configurations_created_by',
    }),
    teacherAssignments: many(examTeacherAssignments),
    components: many(assessmentComponents),
    marksSheet: one(marksSheets, {
      fields: [examSubjectConfigurations.id],
      references: [marksSheets.examSubjectConfigurationId],
    }),
  }),
);

export const examTeacherAssignmentsRelations = relations(
  examTeacherAssignments,
  ({ one }) => ({
    subjectConfiguration: one(examSubjectConfigurations, {
      fields: [
        examTeacherAssignments.schoolId,
        examTeacherAssignments.examSubjectConfigurationId,
      ],
      references: [examSubjectConfigurations.schoolId, examSubjectConfigurations.id],
    }),
    teacher: one(users, {
      fields: [examTeacherAssignments.schoolId, examTeacherAssignments.teacherId],
      references: [users.schoolId, users.id],
      relationName: 'exam_teacher_assignments_teacher',
    }),
    createdBy: one(users, {
      fields: [examTeacherAssignments.schoolId, examTeacherAssignments.createdBy],
      references: [users.schoolId, users.id],
      relationName: 'exam_teacher_assignments_created_by',
    }),
  }),
);

export const assessmentComponentsRelations = relations(
  assessmentComponents,
  ({ many, one }) => ({
    subjectConfiguration: one(examSubjectConfigurations, {
      fields: [
        assessmentComponents.schoolId,
        assessmentComponents.examSubjectConfigurationId,
      ],
      references: [examSubjectConfigurations.schoolId, examSubjectConfigurations.id],
    }),
    markComponents: many(studentMarkComponents),
  }),
);

export const marksSheetsRelations = relations(marksSheets, ({ many, one }) => ({
  subjectConfiguration: one(examSubjectConfigurations, {
    fields: [
      marksSheets.schoolId,
      marksSheets.examSubjectConfigurationId,
    ],
    references: [examSubjectConfigurations.schoolId, examSubjectConfigurations.id],
  }),
  assessmentComponent: one(assessmentComponents, {
    fields: [marksSheets.schoolId, marksSheets.assessmentComponentId],
    references: [assessmentComponents.schoolId, assessmentComponents.id],
  }),
  submittedBy: one(users, {
    fields: [marksSheets.schoolId, marksSheets.submittedBy],
    references: [users.schoolId, users.id],
    relationName: 'marks_sheets_submitted_by',
  }),
  verifiedBy: one(users, {
    fields: [marksSheets.schoolId, marksSheets.verifiedBy],
    references: [users.schoolId, users.id],
    relationName: 'marks_sheets_verified_by',
  }),
  rejectedBy: one(users, {
    fields: [marksSheets.schoolId, marksSheets.rejectedBy],
    references: [users.schoolId, users.id],
    relationName: 'marks_sheets_rejected_by',
  }),
  reopenedBy: one(users, {
    fields: [marksSheets.schoolId, marksSheets.reopenedBy],
    references: [users.schoolId, users.id],
    relationName: 'marks_sheets_reopened_by',
  }),
  lastModifiedBy: one(users, {
    fields: [marksSheets.schoolId, marksSheets.lastModifiedBy],
    references: [users.schoolId, users.id],
    relationName: 'marks_sheets_last_modified_by',
  }),
  createdBy: one(users, {
    fields: [marksSheets.schoolId, marksSheets.createdBy],
    references: [users.schoolId, users.id],
    relationName: 'marks_sheets_created_by',
  }),
  studentMarks: many(studentMarks),
}));

export const studentMarksRelations = relations(studentMarks, ({ many, one }) => ({
  marksSheet: one(marksSheets, {
    fields: [studentMarks.schoolId, studentMarks.marksSheetId],
    references: [marksSheets.schoolId, marksSheets.id],
  }),
  student: one(students, {
    fields: [studentMarks.schoolId, studentMarks.studentId],
    references: [students.schoolId, students.id],
  }),
  enteredBy: one(users, {
    fields: [studentMarks.schoolId, studentMarks.enteredBy],
    references: [users.schoolId, users.id],
    relationName: 'student_marks_entered_by',
  }),
  components: many(studentMarkComponents),
}));

export const studentMarkComponentsRelations = relations(
  studentMarkComponents,
  ({ one }) => ({
    studentMark: one(studentMarks, {
      fields: [studentMarkComponents.schoolId, studentMarkComponents.studentMarkId],
      references: [studentMarks.schoolId, studentMarks.id],
    }),
    assessmentComponent: one(assessmentComponents, {
      fields: [
        studentMarkComponents.schoolId,
        studentMarkComponents.assessmentComponentId,
      ],
      references: [assessmentComponents.schoolId, assessmentComponents.id],
    }),
  }),
);

export const resultPublicationsRelations = relations(
  resultPublications,
  ({ many, one }) => ({
    school: one(schools, {
      fields: [resultPublications.schoolId],
      references: [schools.id],
    }),
    academicYear: one(academicYears, {
      fields: [resultPublications.schoolId, resultPublications.academicYearId],
      references: [academicYears.schoolId, academicYears.id],
    }),
    examination: one(examinations, {
      fields: [resultPublications.schoolId, resultPublications.examinationId],
      references: [examinations.schoolId, examinations.id],
    }),
    class: one(classes, {
      fields: [resultPublications.schoolId, resultPublications.classId],
      references: [classes.schoolId, classes.id],
    }),
    createdBy: one(users, {
      fields: [resultPublications.schoolId, resultPublications.createdBy],
      references: [users.schoolId, users.id],
      relationName: 'result_publications_created_by',
    }),
    lastPublishedBy: one(users, {
      fields: [resultPublications.schoolId, resultPublications.lastPublishedBy],
      references: [users.schoolId, users.id],
      relationName: 'result_publications_last_published_by',
    }),
    lastUnpublishedBy: one(users, {
      fields: [resultPublications.schoolId, resultPublications.lastUnpublishedBy],
      references: [users.schoolId, users.id],
      relationName: 'result_publications_last_unpublished_by',
    }),
    currentSnapshotVersion: one(resultSnapshotVersions, {
      fields: [resultPublications.schoolId, resultPublications.currentSnapshotVersionId],
      references: [resultSnapshotVersions.schoolId, resultSnapshotVersions.id],
      relationName: 'result_publications_current_snapshot_version',
    }),
    versions: many(resultSnapshotVersions, {
      relationName: 'result_snapshot_versions_publication',
    }),
    snapshots: many(publishedResultSnapshots),
    downloadTokens: many(resultDownloadTokens),
    overallSnapshotSources: many(resultSnapshotSources, {
      relationName: 'result_snapshot_sources_overall_publication',
    }),
    sourceSnapshotSources: many(resultSnapshotSources, {
      relationName: 'result_snapshot_sources_source_publication',
    }),
  }),
);

export const resultSnapshotVersionsRelations = relations(
  resultSnapshotVersions,
  ({ many, one }) => ({
    publication: one(resultPublications, {
      fields: [resultSnapshotVersions.schoolId, resultSnapshotVersions.publicationId],
      references: [resultPublications.schoolId, resultPublications.id],
      relationName: 'result_snapshot_versions_publication',
    }),
    generatedBy: one(users, {
      fields: [resultSnapshotVersions.schoolId, resultSnapshotVersions.generatedBy],
      references: [users.schoolId, users.id],
      relationName: 'result_snapshot_versions_generated_by',
    }),
    activatedBy: one(users, {
      fields: [resultSnapshotVersions.schoolId, resultSnapshotVersions.activatedBy],
      references: [users.schoolId, users.id],
      relationName: 'result_snapshot_versions_activated_by',
    }),
    retiredBy: one(users, {
      fields: [resultSnapshotVersions.schoolId, resultSnapshotVersions.retiredBy],
      references: [users.schoolId, users.id],
      relationName: 'result_snapshot_versions_retired_by',
    }),
    currentForPublications: many(resultPublications, {
      relationName: 'result_publications_current_snapshot_version',
    }),
    snapshots: many(publishedResultSnapshots),
    classSummaries: many(resultSnapshotClassSummaries),
    subjectStatistics: many(resultSnapshotSubjectStatistics),
    downloadTokens: many(resultDownloadTokens),
    overallSnapshotSources: many(resultSnapshotSources, {
      relationName: 'result_snapshot_sources_overall_version',
    }),
    sourceSnapshotSources: many(resultSnapshotSources, {
      relationName: 'result_snapshot_sources_source_version',
    }),
  }),
);

export const publishedResultSnapshotsRelations = relations(
  publishedResultSnapshots,
  ({ many, one }) => ({
    publication: one(resultPublications, {
      fields: [publishedResultSnapshots.schoolId, publishedResultSnapshots.publicationId],
      references: [resultPublications.schoolId, resultPublications.id],
    }),
    snapshotVersion: one(resultSnapshotVersions, {
      fields: [
        publishedResultSnapshots.schoolId,
        publishedResultSnapshots.snapshotVersionId,
      ],
      references: [resultSnapshotVersions.schoolId, resultSnapshotVersions.id],
    }),
    student: one(students, {
      fields: [publishedResultSnapshots.schoolId, publishedResultSnapshots.studentId],
      references: [students.schoolId, students.id],
    }),
    class: one(classes, {
      fields: [publishedResultSnapshots.schoolId, publishedResultSnapshots.classId],
      references: [classes.schoolId, classes.id],
    }),
    downloadTokens: many(resultDownloadTokens),
  }),
);

export const resultSnapshotSourcesRelations = relations(
  resultSnapshotSources,
  ({ one }) => ({
    overallPublication: one(resultPublications, {
      fields: [resultSnapshotSources.schoolId, resultSnapshotSources.overallPublicationId],
      references: [resultPublications.schoolId, resultPublications.id],
      relationName: 'result_snapshot_sources_overall_publication',
    }),
    overallSnapshotVersion: one(resultSnapshotVersions, {
      fields: [
        resultSnapshotSources.schoolId,
        resultSnapshotSources.overallSnapshotVersionId,
      ],
      references: [resultSnapshotVersions.schoolId, resultSnapshotVersions.id],
      relationName: 'result_snapshot_sources_overall_version',
    }),
    sourceExamination: one(examinations, {
      fields: [resultSnapshotSources.schoolId, resultSnapshotSources.sourceExaminationId],
      references: [examinations.schoolId, examinations.id],
    }),
    sourcePublication: one(resultPublications, {
      fields: [resultSnapshotSources.schoolId, resultSnapshotSources.sourcePublicationId],
      references: [resultPublications.schoolId, resultPublications.id],
      relationName: 'result_snapshot_sources_source_publication',
    }),
    sourceSnapshotVersion: one(resultSnapshotVersions, {
      fields: [
        resultSnapshotSources.schoolId,
        resultSnapshotSources.sourceSnapshotVersionId,
      ],
      references: [resultSnapshotVersions.schoolId, resultSnapshotVersions.id],
      relationName: 'result_snapshot_sources_source_version',
    }),
  }),
);

export const resultSnapshotClassSummariesRelations = relations(
  resultSnapshotClassSummaries,
  ({ one }) => ({
    snapshotVersion: one(resultSnapshotVersions, {
      fields: [
        resultSnapshotClassSummaries.schoolId,
        resultSnapshotClassSummaries.snapshotVersionId,
      ],
      references: [resultSnapshotVersions.schoolId, resultSnapshotVersions.id],
    }),
    class: one(classes, {
      fields: [resultSnapshotClassSummaries.schoolId, resultSnapshotClassSummaries.classId],
      references: [classes.schoolId, classes.id],
    }),
  }),
);

export const resultSnapshotSubjectStatisticsRelations = relations(
  resultSnapshotSubjectStatistics,
  ({ one }) => ({
    snapshotVersion: one(resultSnapshotVersions, {
      fields: [
        resultSnapshotSubjectStatistics.schoolId,
        resultSnapshotSubjectStatistics.snapshotVersionId,
      ],
      references: [resultSnapshotVersions.schoolId, resultSnapshotVersions.id],
    }),
    class: one(classes, {
      fields: [
        resultSnapshotSubjectStatistics.schoolId,
        resultSnapshotSubjectStatistics.classId,
      ],
      references: [classes.schoolId, classes.id],
    }),
    examination: one(examinations, {
      fields: [
        resultSnapshotSubjectStatistics.schoolId,
        resultSnapshotSubjectStatistics.examinationId,
      ],
      references: [examinations.schoolId, examinations.id],
    }),
    subject: one(subjects, {
      fields: [
        resultSnapshotSubjectStatistics.schoolId,
        resultSnapshotSubjectStatistics.subjectId,
      ],
      references: [subjects.schoolId, subjects.id],
    }),
  }),
);

export const resultDownloadTokensRelations = relations(resultDownloadTokens, ({ one }) => ({
  publication: one(resultPublications, {
    fields: [resultDownloadTokens.schoolId, resultDownloadTokens.publicationId],
    references: [resultPublications.schoolId, resultPublications.id],
  }),
  snapshotVersion: one(resultSnapshotVersions, {
    fields: [resultDownloadTokens.schoolId, resultDownloadTokens.snapshotVersionId],
    references: [resultSnapshotVersions.schoolId, resultSnapshotVersions.id],
  }),
  publishedSnapshot: one(publishedResultSnapshots, {
    fields: [
      resultDownloadTokens.schoolId,
      resultDownloadTokens.publishedResultSnapshotId,
    ],
    references: [publishedResultSnapshots.schoolId, publishedResultSnapshots.id],
  }),
}));


