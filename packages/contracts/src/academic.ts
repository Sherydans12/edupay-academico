import { z } from 'zod';

const opaqueIdSchema = z.string().uuid();
const tenantIdSchema = z.string().min(1).max(128);
const labelSchema = z.string().trim().min(1).max(160);
const personNameSchema = z.string().trim().min(1).max(120);
const dateSchema = z.iso.date();
const timestampSchema = z.iso.datetime({ offset: true });

export const academicYearStatusSchema = z.enum([
  'DRAFT',
  'ACTIVE',
  'CLOSED',
  'ARCHIVED',
]);
export const courseStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']);
export const personStatusSchema = z.enum(['ACTIVE', 'INACTIVE']);
export const subjectStatusSchema = z.enum(['ACTIVE', 'ARCHIVED']);
export const courseSubjectStatusSchema = z.enum(['ACTIVE', 'ARCHIVED']);
export const relationshipStatusSchema = z.enum(['ACTIVE', 'INACTIVE']);

export const academicPreparationCheckStatusSchema = z.enum([
  'READY',
  'ACTION_REQUIRED',
  'BLOCKED',
]);

export const academicPreparationCheckSchema = z
  .object({
    code: z.enum(['ACADEMIC_YEAR', 'COURSES']),
    status: academicPreparationCheckStatusSchema,
    action: z.string().min(1).nullable(),
    message: z.string().min(1),
  })
  .strict();

export const academicPreparationStatusSchema = z
  .object({
    scope: z.literal('ACADEMIC_BASE'),
    status: academicPreparationCheckStatusSchema,
    ready: z.boolean(),
    evaluatedAt: timestampSchema,
    academicYears: z
      .object({
        total: z.number().int().nonnegative(),
        active: z.number().int().nonnegative(),
        draft: z.number().int().nonnegative(),
        selectedActiveYearId: opaqueIdSchema.nullable(),
      })
      .strict(),
    courses: z
      .object({
        activeInSelectedYear: z.number().int().nonnegative().nullable(),
        draftInSelectedYear: z.number().int().nonnegative().nullable(),
      })
      .strict(),
    checks: z.array(academicPreparationCheckSchema).length(2),
  })
  .strict();

export const cursorQuerySchema = z
  .object({
    cursor: opaqueIdSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

export const tenantSchema = z
  .object({
    id: tenantIdSchema,
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .strict();

export const academicYearSchema = z
  .object({
    id: opaqueIdSchema,
    label: labelSchema,
    startDate: dateSchema,
    endDate: dateSchema,
    status: academicYearStatusSchema,
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .strict();

export const createAcademicYearSchema = z
  .object({
    label: labelSchema,
    startDate: dateSchema,
    endDate: dateSchema,
  })
  .strict()
  .refine((value) => value.startDate <= value.endDate, {
    message: 'startDate must be on or before endDate',
    path: ['endDate'],
  });

export const updateAcademicYearSchema = z
  .object({
    label: labelSchema.optional(),
    startDate: dateSchema.optional(),
    endDate: dateSchema.optional(),
    status: academicYearStatusSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required',
  });

const countSchema = z.number().int().nonnegative();

/** Read-only summary of one academic year for the administration overview. */
export const academicYearOverviewSchema = z
  .object({
    academicYearId: opaqueIdSchema,
    courses: z
      .object({
        draft: countSchema,
        active: countSchema,
        archived: countSchema,
      })
      .strict(),
    activeEnrollments: countSchema,
    sourceManagedActiveEnrollments: countSchema,
    /**
     * ADR-0030 (Panel de Dirección). Active enrollments of active students of
     * the year, by payment confirmation. The four buckets add up to
     * `activeEnrollments`; `unset` has no confirmation recorded.
     */
    paymentConfirmation: z
      .object({
        confirmed: countSchema,
        pendingPayment: countSchema,
        paymentReview: countSchema,
        unset: countSchema,
      })
      .strict(),
    /** Tenant-wide count of teachers whose status is ACTIVE. */
    activeTeachers: countSchema,
    /** Active students enrolled in the year whose RUN/IPE is still pending. */
    identificationPendingStudents: countSchema,
    /** Active enrollments of the year with an inactive student or archived course. */
    inconsistentEnrollments: countSchema,
  })
  .strict();

/**
 * Prepares a year's course list from another year: creates the missing labels
 * as DRAFT manual courses. `dryRun` only reports what would happen.
 */
export const copyAcademicYearCoursesSchema = z
  .object({
    sourceAcademicYearId: opaqueIdSchema,
    dryRun: z.boolean().default(false),
  })
  .strict();
export const copyAcademicYearCoursesResultSchema = z
  .object({
    sourceAcademicYearId: opaqueIdSchema,
    targetAcademicYearId: opaqueIdSchema,
    dryRun: z.boolean(),
    toCreate: z.array(labelSchema),
    alreadyPresent: z.array(labelSchema),
    createdCount: countSchema,
  })
  .strict();

export const courseSchema = z
  .object({
    id: opaqueIdSchema,
    academicYearId: opaqueIdSchema,
    source: z.string().min(1).max(80),
    externalReference: z.string().min(1).max(200).nullable(),
    label: labelSchema,
    status: courseStatusSchema,
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .strict();

export const createCourseSchema = z
  .object({
    academicYearId: opaqueIdSchema,
    label: labelSchema,
    status: courseStatusSchema.default('DRAFT'),
  })
  .strict();

export const updateCourseSchema = z
  .object({
    label: labelSchema.optional(),
    status: courseStatusSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required',
  });

const personFields = {
  id: opaqueIdSchema,
  identityUserId: z.string().min(1).max(128).nullable(),
  source: z.string().min(1).max(80),
  externalReference: z.string().min(1).max(200).nullable(),
  firstName: personNameSchema,
  lastName: personNameSchema,
  email: z.email().max(320).nullable(),
  status: personStatusSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
} as const;

export const studentSchema = z
  .object({ ...personFields, identificationPending: z.boolean().optional() })
  .strict();
export const teacherSchema = z.object(personFields).strict();

const createPersonFields = {
  firstName: personNameSchema,
  lastName: personNameSchema,
  email: z.email().max(320).optional(),
} as const;

export const createStudentSchema = z.object(createPersonFields).strict();
export const createTeacherSchema = z.object(createPersonFields).strict();

const updatePersonFields = {
  firstName: personNameSchema.optional(),
  lastName: personNameSchema.optional(),
  email: z.email().max(320).nullable().optional(),
} as const;

export const updateStudentSchema = z
  .object(updatePersonFields)
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required',
  });
export const updateTeacherSchema = z
  .object(updatePersonFields)
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required',
  });

/** ADR-0030: a free-text search is split on whitespace into AND-ed tokens. */
export const maxSearchTokens = 6;

/** Splits a search text into whitespace-separated tokens (no empty tokens). */
export function searchTokens(search: string): string[] {
  return search.split(/\s+/).filter((token) => token.length > 0);
}

export const searchTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine((value) => searchTokens(value).length <= maxSearchTokens, {
    message: `search accepts at most ${maxSearchTokens} words`,
  });

export const personListQuerySchema = cursorQuerySchema.extend({
  search: searchTextSchema.optional(),
  status: personStatusSchema.optional(),
});

/** Payment confirmation filter; `UNSET` selects enrollments with none recorded. */
export const paymentConfirmationFilterSchema = z.enum([
  'PENDING_PAYMENT',
  'CONFIRMED',
  'PAYMENT_REVIEW',
  'UNSET',
]);

/**
 * Student list filters. With `academicYearId`, each item also carries the
 * student's active enrollment in that year (`yearEnrollment`, or null).
 */
export const studentListQuerySchema = personListQuerySchema
  .extend({
    academicYearId: opaqueIdSchema.optional(),
    identificationPending: z.literal('true').optional(),
    /** ADR-0030: only students with an active enrollment in this course. */
    courseId: opaqueIdSchema.optional(),
    /**
     * ADR-0030: only students whose active enrollment has this payment
     * confirmation. It needs the year (or the course, which implies it).
     */
    paymentConfirmation: paymentConfirmationFilterSchema.optional(),
  })
  .refine(
    (value) =>
      value.paymentConfirmation === undefined ||
      value.academicYearId !== undefined ||
      value.courseId !== undefined,
    {
      message: 'paymentConfirmation requires academicYearId or courseId',
      path: ['paymentConfirmation'],
    },
  );

export const verifiedIdentityLinkSchema = z
  .object({
    identityUserId: z.string().min(1).max(128),
  })
  .strict();

export const subjectSchema = z
  .object({
    id: opaqueIdSchema,
    name: labelSchema,
    status: subjectStatusSchema,
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .strict();

export const createSubjectSchema = z.object({ name: labelSchema }).strict();
export const updateSubjectSchema = z
  .object({
    name: labelSchema.optional(),
    status: subjectStatusSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required',
  });

export const courseSubjectSchema = z
  .object({
    id: opaqueIdSchema,
    courseId: opaqueIdSchema,
    subjectId: opaqueIdSchema,
    defaultForCourse: z.boolean(),
    sortOrder: z.number().int().min(0),
    status: courseSubjectStatusSchema,
    course: courseSchema.optional(),
    subject: subjectSchema.optional(),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .strict();

export const createCourseSubjectSchema = z
  .object({
    courseId: opaqueIdSchema,
    subjectId: opaqueIdSchema,
    defaultForCourse: z.boolean().default(true),
    sortOrder: z.number().int().min(0).max(10_000).default(0),
  })
  .strict();

export const updateCourseSubjectSchema = z
  .object({
    defaultForCourse: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    status: courseSubjectStatusSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required',
  });

export const courseListQuerySchema = cursorQuerySchema.extend({
  academicYearId: opaqueIdSchema.optional(),
  status: courseStatusSchema.optional(),
  /** ADR-0030: tokenized, case-insensitive match on the course label. */
  search: searchTextSchema.optional(),
});
export const subjectListQuerySchema = cursorQuerySchema.extend({
  status: subjectStatusSchema.optional(),
});
export const courseSubjectListQuerySchema = cursorQuerySchema.extend({
  courseId: opaqueIdSchema.optional(),
  subjectId: opaqueIdSchema.optional(),
  status: courseSubjectStatusSchema.optional(),
});

export const enrollmentPaymentConfirmationSchema = z.enum([
  'PENDING_PAYMENT',
  'CONFIRMED',
  'PAYMENT_REVIEW',
]);

export const courseEnrollmentSchema = z
  .object({
    id: opaqueIdSchema,
    studentId: opaqueIdSchema,
    courseId: opaqueIdSchema,
    source: z.string().min(1).max(80),
    externalReference: z.string().min(1).max(420).nullable(),
    status: relationshipStatusSchema,
    paymentConfirmation: enrollmentPaymentConfirmationSchema.nullable().optional(),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .strict();
export const createCourseEnrollmentSchema = z
  .object({
    studentId: opaqueIdSchema,
    courseId: opaqueIdSchema,
  })
  .strict();

export const courseEnrollmentPromotionDecisionSchema = z.enum([
  'PROMOTE',
  'REPEAT',
  'TRANSFER',
  'DEFER',
  'NO_CONTINUE',
  'SOURCE_MANAGED',
]);
export const courseEnrollmentPromotionOverrideLimit = 400;
export const courseEnrollmentPromotionRosterLimit = 10_000;

export const promoteCourseEnrollmentsSchema = z
  .object({
    sourceCourseId: opaqueIdSchema,
    targetAcademicYearId: opaqueIdSchema,
    defaultTargetCourseId: opaqueIdSchema,
    expectedRosterFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    draftRevision: z.number().int().positive().optional(),
    overrides: z
      .array(
        z
          .object({
            sourceEnrollmentId: opaqueIdSchema,
            targetCourseId: opaqueIdSchema.nullable(),
            decision: z.enum(['REPEAT', 'TRANSFER', 'DEFER', 'NO_CONTINUE']),
          })
          .strict(),
      )
      .max(courseEnrollmentPromotionOverrideLimit),
  })
  .strict()
  .superRefine((value, context) => {
    const overrideIds = new Set(
      value.overrides.map((override) => override.sourceEnrollmentId),
    );

    if (overrideIds.size !== value.overrides.length) {
      context.addIssue({
        code: 'custom',
        message: 'overrides must not contain duplicate enrollments',
        path: ['overrides'],
      });
    }

    value.overrides.forEach((override, index) => {
      const hasTarget = override.targetCourseId !== null;
      const withoutTarget = ['DEFER', 'NO_CONTINUE'].includes(
        override.decision,
      );
      if (withoutTarget && hasTarget) {
        context.addIssue({
          code: 'custom',
          message: 'This decision cannot have a target course',
          path: ['overrides', index, 'targetCourseId'],
        });
      }
      if (!withoutTarget && !hasTarget) {
        context.addIssue({
          code: 'custom',
          message: 'A repeat or transfer decision requires a target course',
          path: ['overrides', index, 'targetCourseId'],
        });
      }
      if (
        override.decision === 'TRANSFER' &&
        override.targetCourseId === value.defaultTargetCourseId
      ) {
        context.addIssue({
          code: 'custom',
          message: 'TRANSFER must use a different target course',
          path: ['overrides', index, 'targetCourseId'],
        });
      }
    });
  });

export const saveCourseRolloverDraftSchema = z
  .object({
    expectedRevision: z.number().int().nonnegative(),
    plan: promoteCourseEnrollmentsSchema,
  })
  .strict();

export const courseRolloverDraftSchema = z
  .object({
    revision: z.number().int().positive(),
    preparedRevision: z.number().int().positive().nullable(),
    updatedAt: timestampSchema,
    plan: promoteCourseEnrollmentsSchema,
  })
  .strict();

export const courseRolloverDraftResponseSchema = z
  .object({ draft: courseRolloverDraftSchema.nullable() })
  .strict();

export type SaveCourseRolloverDraft = z.infer<
  typeof saveCourseRolloverDraftSchema
>;

export const courseEnrollmentPromotionResultSchema = z
  .object({
    sourceCourseId: opaqueIdSchema,
    targetAcademicYearId: opaqueIdSchema,
    defaultTargetCourseId: opaqueIdSchema,
    sourceRosterCount: z.number().int().nonnegative(),
    promotedCount: z.number().int().nonnegative(),
    repeatedCount: z.number().int().nonnegative(),
    transferredCount: z.number().int().nonnegative(),
    deferredCount: z.number().int().nonnegative(),
    sourceManagedCount: z.number().int().nonnegative(),
    completedAt: timestampSchema,
  })
  .strict();

export const studentSubjectEnrollmentSchema = z
  .object({
    id: opaqueIdSchema,
    studentId: opaqueIdSchema,
    courseSubjectId: opaqueIdSchema,
    status: relationshipStatusSchema,
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .strict();
export const createStudentSubjectEnrollmentSchema = z
  .object({
    studentId: opaqueIdSchema,
    courseSubjectId: opaqueIdSchema,
  })
  .strict();

export const courseSubjectTeacherSchema = z
  .object({
    id: opaqueIdSchema,
    teacherId: opaqueIdSchema,
    courseSubjectId: opaqueIdSchema,
    status: relationshipStatusSchema,
    teacher: teacherSchema.optional(),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .strict();
export const assignCourseSubjectTeachersSchema = z
  .object({
    courseSubjectId: opaqueIdSchema,
    teacherIds: z.array(opaqueIdSchema).min(1).max(50),
  })
  .strict()
  .refine(
    (value) => new Set(value.teacherIds).size === value.teacherIds.length,
    {
      message: 'teacherIds must not contain duplicates',
      path: ['teacherIds'],
    },
  );

export const courseRosterItemSchema = z
  .object({
    enrollmentId: opaqueIdSchema,
    sourceManaged: z.boolean(),
    paymentConfirmation: enrollmentPaymentConfirmationSchema.nullable().optional(),
    student: studentSchema,
  })
  .strict();
/** ADR-0030: roster filters. `identificationPending` keeps provisional students. */
export const courseRosterQuerySchema = z
  .object({
    cursor: opaqueIdSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    search: searchTextSchema.optional(),
    paymentConfirmation: paymentConfirmationFilterSchema.optional(),
    identificationPending: z.literal('true').optional(),
  })
  .strict();
export const courseRosterPageSchema = z
  .object({
    items: z.array(courseRosterItemSchema),
    nextCursor: opaqueIdSchema.nullable(),
    totalCount: z.number().int().nonnegative(),
  })
  .strict();
/**
 * Active course enrollments whose student is inactive or whose course is
 * archived. They stay active until an administrator closes them, so they would
 * otherwise keep counting in rosters and in the financial projection.
 */
export const inconsistentCourseEnrollmentReasonSchema = z.enum([
  'STUDENT_INACTIVE',
  'COURSE_ARCHIVED',
]);
export const inconsistentCourseEnrollmentItemSchema = z
  .object({
    enrollmentId: opaqueIdSchema,
    sourceManaged: z.boolean(),
    reasons: z.array(inconsistentCourseEnrollmentReasonSchema).min(1),
    student: z
      .object({
        id: opaqueIdSchema,
        firstName: personNameSchema,
        lastName: personNameSchema,
        status: personStatusSchema,
      })
      .strict(),
    course: z
      .object({
        id: opaqueIdSchema,
        label: labelSchema,
        status: courseStatusSchema,
      })
      .strict(),
    academicYear: z
      .object({
        id: opaqueIdSchema,
        label: labelSchema,
        status: academicYearStatusSchema,
      })
      .strict(),
  })
  .strict();
export const inconsistentCourseEnrollmentPageSchema = z
  .object({
    items: z.array(inconsistentCourseEnrollmentItemSchema),
    nextCursor: opaqueIdSchema.nullable(),
    totalCount: z.number().int().nonnegative(),
  })
  .strict();
export const courseRosterSummarySchema = z
  .object({
    sourceCourseId: opaqueIdSchema,
    fingerprint: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    totalCount: z.number().int().nonnegative(),
    sourceManagedCount: z.number().int().nonnegative(),
    operationAllowed: z.boolean(),
    maxRosterCount: z.number().int().positive(),
  })
  .strict();
export const courseSubjectRosterItemSchema = z
  .object({
    access: z.array(z.enum(['COURSE_DEFAULT', 'DIRECT'])).min(1),
    student: studentSchema,
  })
  .strict();

/** ADR-0030 §5.1: enrollment history of one student, newest year first. */
export const studentEnrollmentHistoryQuerySchema = z
  .object({
    cursor: opaqueIdSchema.optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    academicYearId: opaqueIdSchema.optional(),
    status: relationshipStatusSchema.optional(),
  })
  .strict();
export const studentEnrollmentHistoryItemSchema = z
  .object({
    id: opaqueIdSchema,
    studentId: opaqueIdSchema,
    academicYear: z
      .object({
        id: opaqueIdSchema,
        label: labelSchema,
        startDate: dateSchema,
        endDate: dateSchema,
        status: academicYearStatusSchema,
      })
      .strict(),
    course: z
      .object({
        id: opaqueIdSchema,
        label: labelSchema,
        status: courseStatusSchema,
      })
      .strict(),
    source: z.string().min(1).max(80),
    status: relationshipStatusSchema,
    paymentConfirmation: enrollmentPaymentConfirmationSchema.nullable(),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .strict();
export const studentEnrollmentHistoryPageSchema = z
  .object({
    items: z.array(studentEnrollmentHistoryItemSchema),
    nextCursor: opaqueIdSchema.nullable(),
    totalCount: z.number().int().nonnegative().optional(),
  })
  .strict();

/** ADR-0030 §5.1: narrows the effective subjects of a student to one year. */
export const studentEffectiveCourseSubjectsQuerySchema = z
  .object({ academicYearId: opaqueIdSchema.optional() })
  .strict();

/** ADR-0030 §5.2: course subjects taught by one teacher. */
export const teacherCourseSubjectsQuerySchema = z
  .object({
    cursor: opaqueIdSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    academicYearId: opaqueIdSchema.optional(),
    status: courseSubjectStatusSchema.optional(),
    assignmentStatus: relationshipStatusSchema.default('ACTIVE'),
  })
  .strict();
export const teacherCourseSubjectItemSchema = z
  .object({
    assignmentId: opaqueIdSchema,
    assignmentStatus: relationshipStatusSchema,
    courseSubjectId: opaqueIdSchema,
    courseSubjectStatus: courseSubjectStatusSchema,
    academicYear: z
      .object({
        id: opaqueIdSchema,
        label: labelSchema,
        status: academicYearStatusSchema,
      })
      .strict(),
    course: z
      .object({
        id: opaqueIdSchema,
        label: labelSchema,
        status: courseStatusSchema,
      })
      .strict(),
    subject: z.object({ id: opaqueIdSchema, name: labelSchema }).strict(),
    /** Distinct active students with access to the course subject. */
    activeStudentCount: countSchema,
  })
  .strict();
export const teacherCourseSubjectsPageSchema = z
  .object({
    items: z.array(teacherCourseSubjectItemSchema),
    nextCursor: opaqueIdSchema.nullable(),
    totalCount: z.number().int().nonnegative().optional(),
  })
  .strict();

/** ADR-0030 §5.3: enrollment progress by course of one academic year. */
export const academicYearEnrollmentSummaryQuerySchema = z
  .object({
    cursor: opaqueIdSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export const academicYearEnrollmentSummaryItemSchema = z
  .object({
    courseId: opaqueIdSchema,
    courseLabel: labelSchema,
    courseStatus: courseStatusSchema,
    activeEnrollments: countSchema,
    confirmed: countSchema,
    pendingPayment: countSchema,
    paymentReview: countSchema,
    unsetPaymentConfirmation: countSchema,
    identificationPending: countSchema,
    inconsistentEnrollments: countSchema,
  })
  .strict();
export const academicYearEnrollmentSummaryPageSchema = z
  .object({
    items: z.array(academicYearEnrollmentSummaryItemSchema),
    nextCursor: opaqueIdSchema.nullable(),
    totalCount: z.number().int().nonnegative().optional(),
  })
  .strict();

export const academicYearPageSchema = z.object({
  items: z.array(academicYearSchema),
  nextCursor: opaqueIdSchema.nullable(),
  totalCount: z.number().int().nonnegative().optional(),
});
export const coursePageSchema = z.object({
  items: z.array(courseSchema),
  nextCursor: opaqueIdSchema.nullable(),
  totalCount: z.number().int().nonnegative().optional(),
});
export const studentYearEnrollmentSchema = z
  .object({
    enrollmentId: opaqueIdSchema,
    courseId: opaqueIdSchema,
    courseLabel: labelSchema,
    paymentConfirmation: enrollmentPaymentConfirmationSchema
      .nullable()
      .optional(),
  })
  .strict();
/** Present only when the list was requested for an academic year. */
export const studentListItemSchema = studentSchema
  .extend({ yearEnrollment: studentYearEnrollmentSchema.nullable().optional() })
  .strict();
export const studentPageSchema = z.object({
  items: z.array(studentListItemSchema),
  nextCursor: opaqueIdSchema.nullable(),
  totalCount: z.number().int().nonnegative().optional(),
});
export const teacherPageSchema = z.object({
  items: z.array(teacherSchema),
  nextCursor: opaqueIdSchema.nullable(),
  totalCount: z.number().int().nonnegative().optional(),
});
export const subjectPageSchema = z.object({
  items: z.array(subjectSchema),
  nextCursor: opaqueIdSchema.nullable(),
  totalCount: z.number().int().nonnegative().optional(),
});
export const courseSubjectPageSchema = z.object({
  items: z.array(courseSubjectSchema),
  nextCursor: opaqueIdSchema.nullable(),
  totalCount: z.number().int().nonnegative().optional(),
});

export type CursorQuery = z.infer<typeof cursorQuerySchema>;
export type PaymentConfirmationFilter = z.infer<
  typeof paymentConfirmationFilterSchema
>;
export type CourseRosterQuery = z.infer<typeof courseRosterQuerySchema>;
export type StudentEnrollmentHistoryQuery = z.infer<
  typeof studentEnrollmentHistoryQuerySchema
>;
export type StudentEnrollmentHistoryItem = z.infer<
  typeof studentEnrollmentHistoryItemSchema
>;
export type StudentEnrollmentHistoryPage = z.infer<
  typeof studentEnrollmentHistoryPageSchema
>;
export type StudentEffectiveCourseSubjectsQuery = z.infer<
  typeof studentEffectiveCourseSubjectsQuerySchema
>;
export type TeacherCourseSubjectsQuery = z.infer<
  typeof teacherCourseSubjectsQuerySchema
>;
export type TeacherCourseSubjectItem = z.infer<
  typeof teacherCourseSubjectItemSchema
>;
export type TeacherCourseSubjectsPage = z.infer<
  typeof teacherCourseSubjectsPageSchema
>;
export type AcademicYearEnrollmentSummaryQuery = z.infer<
  typeof academicYearEnrollmentSummaryQuerySchema
>;
export type AcademicYearEnrollmentSummaryItem = z.infer<
  typeof academicYearEnrollmentSummaryItemSchema
>;
export type AcademicYearEnrollmentSummaryPage = z.infer<
  typeof academicYearEnrollmentSummaryPageSchema
>;
export type AcademicPreparationStatus = z.infer<
  typeof academicPreparationStatusSchema
>;
export type PersonListQuery = z.infer<typeof personListQuerySchema>;
export type StudentListQuery = z.infer<typeof studentListQuerySchema>;
export type StudentListItem = z.infer<typeof studentListItemSchema>;
export type CourseListQuery = z.infer<typeof courseListQuerySchema>;
export type SubjectListQuery = z.infer<typeof subjectListQuerySchema>;
export type CourseSubjectListQuery = z.infer<
  typeof courseSubjectListQuerySchema
>;
export type CreateAcademicYear = z.infer<typeof createAcademicYearSchema>;
export type UpdateAcademicYear = z.infer<typeof updateAcademicYearSchema>;
export type AcademicYearOverview = z.infer<typeof academicYearOverviewSchema>;
export type CopyAcademicYearCourses = z.input<
  typeof copyAcademicYearCoursesSchema
>;
export type CopyAcademicYearCoursesResult = z.infer<
  typeof copyAcademicYearCoursesResultSchema
>;
export type CreateCourse = z.infer<typeof createCourseSchema>;
export type UpdateCourse = z.infer<typeof updateCourseSchema>;
export type CreateStudent = z.infer<typeof createStudentSchema>;
export type UpdateStudent = z.infer<typeof updateStudentSchema>;
export type CreateTeacher = z.infer<typeof createTeacherSchema>;
export type UpdateTeacher = z.infer<typeof updateTeacherSchema>;
export type VerifiedIdentityLink = z.infer<typeof verifiedIdentityLinkSchema>;
export type CreateSubject = z.infer<typeof createSubjectSchema>;
export type UpdateSubject = z.infer<typeof updateSubjectSchema>;
export type CreateCourseSubject = z.infer<typeof createCourseSubjectSchema>;
export type UpdateCourseSubject = z.infer<typeof updateCourseSubjectSchema>;
export type CourseSubject = z.infer<typeof courseSubjectSchema>;
export type CreateCourseEnrollment = z.infer<
  typeof createCourseEnrollmentSchema
>;
export type PromoteCourseEnrollments = z.infer<
  typeof promoteCourseEnrollmentsSchema
>;
export type CourseEnrollmentPromotionResult = z.infer<
  typeof courseEnrollmentPromotionResultSchema
>;
export type CourseRosterItem = z.infer<typeof courseRosterItemSchema>;
export type CourseRosterPage = z.infer<typeof courseRosterPageSchema>;
export type InconsistentCourseEnrollmentReason = z.infer<
  typeof inconsistentCourseEnrollmentReasonSchema
>;
export type InconsistentCourseEnrollmentItem = z.infer<
  typeof inconsistentCourseEnrollmentItemSchema
>;
export type InconsistentCourseEnrollmentPage = z.infer<
  typeof inconsistentCourseEnrollmentPageSchema
>;
export type CourseRosterSummary = z.infer<typeof courseRosterSummarySchema>;
export type CreateStudentSubjectEnrollment = z.infer<
  typeof createStudentSubjectEnrollmentSchema
>;
export type AssignCourseSubjectTeachers = z.infer<
  typeof assignCourseSubjectTeachersSchema
>;
