import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  ACADEMIC_AUDIT_PORT,
  type AcademicAuditEvent,
  type AcademicAuditPort,
} from '../src/academic/academic-audit.port';
import { configureApplication } from '../src/bootstrap/configure-application';
import { EnrollmentPaymentConfirmationService } from '../src/academic/enrollment-payment-confirmation.service';
import { FinancialProjectionConfigService } from '../src/financial-projection/financial-projection-config.service';
import { FinancialProjectionProducerService } from '../src/financial-projection/financial-projection-producer.service';
import { PrismaService } from '../src/persistence/prisma.service';
import { IdentityInternalFixture } from './support/identity-internal.fixture';
import { IdentityJwksFixture } from './support/identity-jwks.fixture';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

describe.runIf(testDatabaseUrl)(
  'Academic Structure domain (PostgreSQL e2e)',
  () => {
    const fixture = new IdentityJwksFixture();
    const identityInternal = new IdentityInternalFixture();
    const audit: AcademicAuditPort & { events: AcademicAuditEvent[] } = {
      events: [],
      record(event) {
        this.events.push(event);
        return Promise.resolve();
      },
    };
    let application: INestApplication;
    let prisma: PrismaService;

    beforeAll(async () => {
      await fixture.start();
      await identityInternal.start();
      for (const [key, value] of Object.entries({
        ...fixture.environment(),
        ...identityInternal.environment(),
      })) {
        vi.stubEnv(key, value);
      }
      vi.stubEnv('DATABASE_URL', testDatabaseUrl as string);

      const { AppModule } = await import('../src/app.module');
      const testingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(ACADEMIC_AUDIT_PORT)
        .useValue(audit)
        .compile();

      application = testingModule.createNestApplication();
      configureApplication(application);
      await application.init();
      prisma = application.get(PrismaService);
    });

    beforeEach(async () => {
      identityInternal.reset();
      audit.events.length = 0;
      await prisma.commandReceipt.deleteMany();
      await prisma.courseRolloverDraft.deleteMany();
      await prisma.financialProjectionOutboxEvent.deleteMany();
      await prisma.financialProjectionSnapshotItem.deleteMany();
      await prisma.financialProjectionSnapshot.deleteMany();
      await prisma.inAppNotification.deleteMany();
      await prisma.notificationDelivery.deleteMany();
      await prisma.notificationEvent.deleteMany();
      await prisma.review.deleteMany();
      await prisma.fileReference.deleteMany();
      await prisma.fileObject.deleteMany();
      await prisma.uploadIntent.deleteMany();
      await prisma.blobDerivative.deleteMany();
      await prisma.submissionRevision.deleteMany();
      await prisma.submission.deleteMany();
      await prisma.storedBlob.deleteMany();
      await prisma.storageUsageAccount.deleteMany();
      await prisma.storageQuotaPolicy.deleteMany();
      await prisma.contentRevision.deleteMany();
      await prisma.learningItemDraft.deleteMany();
      await prisma.learningItem.deleteMany();
      await prisma.learningUnit.deleteMany();
      await prisma.courseSubjectTeacher.deleteMany();
      await prisma.studentSubjectEnrollment.deleteMany();
      await prisma.courseEnrollment.deleteMany();
      await prisma.courseSubject.deleteMany();
      await prisma.subject.deleteMany();
      await prisma.teacher.deleteMany();
      await prisma.student.deleteMany();
      await prisma.course.deleteMany();
      await prisma.syncFullPresence.deleteMany();
      await prisma.syncItemResult.deleteMany();
      await prisma.syncLease.deleteMany();
      await prisma.syncRun.deleteMany();
      await prisma.syncState.deleteMany();
      await prisma.syncConfiguration.deleteMany();
      await prisma.academicYear.deleteMany();
      await prisma.tenant.deleteMany();
    });

    afterAll(async () => {
      await application.close();
      await identityInternal.close();
      await fixture.close();
      vi.unstubAllEnvs();
    });

    it('uses the HTTP bridge only for high-risk identity linking', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const student = await createStudent(admin, 'Camila', 'Conectada');

      expect(identityInternal.requests).toHaveLength(0);

      const linked = await link(admin, 'students', student.id, 'student-user');

      expect(
        identityInternal.requests.map(({ method, url }) => ({ method, url })),
      ).toEqual([
        {
          method: 'GET',
          url: '/internal/v1/sessions/session-tenant-a-admin-a/status',
        },
        {
          method: 'POST',
          url: '/internal/v1/identity-users/resolve',
        },
      ]);
      expect(identityInternal.requests[1]?.body).toMatchObject({
        actor: {
          identityUserId: 'admin-a',
          membershipId: 'membership-tenant-a-admin-a',
          sessionId: 'session-tenant-a-admin-a',
          tenantId: 'tenant-a',
        },
        expectedRole: 'STUDENT',
        targetIdentityUserId: 'student-user',
      });
      expect(linked).toMatchObject({ identityUserId: 'student-user' });
      expect(linked).not.toHaveProperty('membershipId');
    });

    it('rejects client-provided tenant and role fields before Identity is called', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const teacher = await createTeacher(admin, 'Teresa', 'Validada');

      await api(admin)
        .put(`/api/v1/teachers/${teacher.id}/identity-link`)
        .send({
          identityUserId: 'teacher-user',
          tenantId: 'tenant-b',
        })
        .expect(403);

      await api(admin)
        .put(`/api/v1/teachers/${teacher.id}/identity-link`)
        .send({
          expectedRole: 'STUDENT',
          identityUserId: 'teacher-user',
        })
        .expect(400);

      expect(
        identityInternal.requests.map(({ method, url }) => ({ method, url })),
      ).toEqual([
        {
          method: 'GET',
          url: '/internal/v1/sessions/session-tenant-a-admin-a/status',
        },
      ]);
    });

    it('isolates reads, labels, and every cross-tenant relationship', async () => {
      const adminA = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const adminB = await token('tenant-b', 'admin-b', ['TENANT_ADMIN']);
      const a = await createStructure(
        adminA,
        '2026',
        '6° Básico A',
        'Matemáticas',
      );
      const b = await createStructure(
        adminB,
        '2026',
        '6° Básico A',
        'Matemáticas',
      );
      const studentA = await createStudent(adminA, 'Ana', 'Alba');
      const studentB = await createStudent(adminB, 'Berta', 'Bravo');
      const teacherB = await createTeacher(adminB, 'Tomás', 'Bravo');

      await api(adminA).get(`/api/v1/students/${studentB.id}`).expect(404);
      await api(adminA)
        .post('/api/v1/course-enrollments')
        .send({ studentId: studentA.id, courseId: b.course.id })
        .expect(404);
      await api(adminA)
        .post('/api/v1/course-subjects')
        .send({ courseId: a.course.id, subjectId: b.subject.id })
        .expect(404);
      await api(adminA)
        .post('/api/v1/student-subject-enrollments')
        .send({ studentId: studentB.id, courseSubjectId: a.courseSubject.id })
        .expect(404);
      await api(adminA)
        .post('/api/v1/course-subject-teachers')
        .send({
          courseSubjectId: a.courseSubject.id,
          teacherIds: [teacherB.id],
        })
        .expect(404);

      expect(
        await prisma.academicYear.count({ where: { label: '2026' } }),
      ).toBe(2);
      expect(
        await prisma.subject.count({ where: { name: 'Matemáticas' } }),
      ).toBe(2);
    });

    it('derives the academic base preparation status without attributing draft courses prematurely', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);

      const empty = await api(admin)
        .get('/api/v1/academic-preparation/status')
        .expect(200);
      expect(empty.body).toMatchObject({
        status: 'ACTION_REQUIRED',
        ready: false,
        academicYears: {
          total: 0,
          active: 0,
          draft: 0,
          selectedActiveYearId: null,
        },
        courses: {
          activeInSelectedYear: null,
          draftInSelectedYear: null,
        },
      });
      expect(empty.body.checks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'ACADEMIC_YEAR',
            action: 'Crear año académico',
          }),
        ]),
      );

      const year = await post(admin, '/api/v1/academic-years', {
        label: '2026',
        startDate: '2026-03-01',
        endDate: '2026-12-20',
      });
      const draftCourse = await post(admin, '/api/v1/courses', {
        academicYearId: year.id,
        label: '5° A',
        status: 'DRAFT',
      });

      const beforeActivation = await api(admin)
        .get('/api/v1/academic-preparation/status')
        .expect(200);
      expect(beforeActivation.body).toMatchObject({
        status: 'ACTION_REQUIRED',
        academicYears: {
          total: 1,
          active: 0,
          draft: 1,
          selectedActiveYearId: null,
        },
        courses: {
          activeInSelectedYear: null,
          draftInSelectedYear: null,
        },
      });

      await patch(admin, `/api/v1/academic-years/${year.id}`, {
        status: 'ACTIVE',
      });
      const beforeCourseActivation = await api(admin)
        .get('/api/v1/academic-preparation/status')
        .expect(200);
      expect(beforeCourseActivation.body).toMatchObject({
        status: 'ACTION_REQUIRED',
        academicYears: { selectedActiveYearId: year.id },
        courses: { activeInSelectedYear: 0, draftInSelectedYear: 1 },
      });

      await patch(admin, `/api/v1/courses/${draftCourse.id}`, {
        status: 'ACTIVE',
      });
      const ready = await api(admin)
        .get('/api/v1/academic-preparation/status')
        .expect(200);
      expect(ready.body).toMatchObject({
        status: 'READY',
        ready: true,
        academicYears: { selectedActiveYearId: year.id },
        courses: { activeInSelectedYear: 1, draftInSelectedYear: 0 },
      });

      const secondYear = await post(admin, '/api/v1/academic-years', {
        label: '2027',
        startDate: '2027-03-01',
        endDate: '2027-12-20',
      });
      await patch(admin, `/api/v1/academic-years/${secondYear.id}`, {
        status: 'ACTIVE',
      });
      const ambiguous = await api(admin)
        .get('/api/v1/academic-preparation/status')
        .expect(200);
      expect(ambiguous.body).toMatchObject({
        status: 'BLOCKED',
        ready: false,
        academicYears: { active: 2, selectedActiveYearId: null },
        courses: { activeInSelectedYear: null, draftInSelectedYear: null },
      });
    });

    it('requires the current active membership and preserves tenant isolation for preparation status', async () => {
      const adminA = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const adminB = await token('tenant-b', 'admin-b', ['TENANT_ADMIN']);
      const structureB = await createStructure(
        adminB,
        '2026',
        '6° Básico A',
        'Matemáticas',
      );

      const statusA = await api(adminA)
        .get('/api/v1/academic-preparation/status')
        .expect(200);
      expect(statusA.body.academicYears.total).toBe(0);

      const statusB = await api(adminB)
        .get('/api/v1/academic-preparation/status')
        .expect(200);
      expect(statusB.body).toMatchObject({
        status: 'READY',
        academicYears: {
          total: 1,
          selectedActiveYearId: structureB.year.id,
        },
        courses: { activeInSelectedYear: 1 },
      });

      await api(adminA)
        .get('/api/v1/academic-preparation/status?tenantId=tenant-b')
        .expect(403);

      const teacher = await token('tenant-a', 'teacher-user', ['TEACHER']);
      await api(teacher).get('/api/v1/academic-preparation/status').expect(403);

      const systemAdmin = await token('tenant-a', 'system-user', [
        'SYSTEM_ADMIN',
      ]);
      await api(systemAdmin)
        .get('/api/v1/academic-preparation/status')
        .expect(403);

      identityInternal.sessionResponse = {
        active: false,
        identityUserId: 'admin-b',
        membershipActive: false,
        membershipId: 'membership-tenant-b-admin-b',
        sessionActive: false,
        sessionId: 'session-tenant-b-admin-b',
        tenantId: 'tenant-b',
      };
      await api(adminB).get('/api/v1/academic-preparation/status').expect(403);
    });

    it('enforces manual course label uniqueness without assuming global uniqueness across sources', async () => {
      const adminA = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const adminB = await token('tenant-b', 'admin-b', ['TENANT_ADMIN']);
      const yearA = await post(adminA, '/api/v1/academic-years', {
        label: '2026',
        startDate: '2026-03-01',
        endDate: '2026-12-20',
      });
      await patch(adminA, `/api/v1/academic-years/${yearA.id}`, {
        status: 'ACTIVE',
      });
      await post(adminA, '/api/v1/courses', {
        academicYearId: yearA.id,
        label: '5° A',
        status: 'ACTIVE',
      });
      await api(adminA)
        .post('/api/v1/courses')
        .send({ academicYearId: yearA.id, label: '5° A', status: 'DRAFT' })
        .expect(409);

      const yearB = await post(adminB, '/api/v1/academic-years', {
        label: '2026',
        startDate: '2026-03-01',
        endDate: '2026-12-20',
      });
      await patch(adminB, `/api/v1/academic-years/${yearB.id}`, {
        status: 'ACTIVE',
      });
      await post(adminB, '/api/v1/courses', {
        academicYearId: yearB.id,
        label: '5° A',
        status: 'ACTIVE',
      });

      await prisma.course.create({
        data: {
          tenantId: 'tenant-a',
          academicYearId: yearA.id,
          source: 'EDUPAY',
          externalReference: 'edupay-5-a',
          label: '5° A',
          status: 'ACTIVE',
        },
      });
      expect(
        await prisma.course.count({
          where: {
            tenantId: 'tenant-a',
            academicYearId: yearA.id,
            label: '5° A',
          },
        }),
      ).toBe(2);
    });

    it('enforces coherent dates and forward-only/read-only year and course lifecycles', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      await api(admin)
        .post('/api/v1/academic-years')
        .send({ label: 'bad', startDate: '2026-12-01', endDate: '2026-03-01' })
        .expect(400);

      const year = await post(admin, '/api/v1/academic-years', {
        label: '2026',
        startDate: '2026-03-01',
        endDate: '2026-12-20',
      });
      await api(admin)
        .post('/api/v1/courses')
        .send({ academicYearId: year.id, label: '5° A', status: 'ACTIVE' })
        .expect(409);
      await patch(admin, `/api/v1/academic-years/${year.id}`, {
        status: 'ACTIVE',
      });
      const course = await post(admin, '/api/v1/courses', {
        academicYearId: year.id,
        label: '5° A',
        status: 'ACTIVE',
      });
      await api(admin)
        .patch(`/api/v1/academic-years/${year.id}`)
        .send({ label: 'changed' })
        .expect(409);
      await patch(admin, `/api/v1/academic-years/${year.id}`, {
        status: 'CLOSED',
      });
      await api(admin)
        .post('/api/v1/courses')
        .send({ academicYearId: year.id, label: '5° B' })
        .expect(409);
      await api(admin)
        .patch(`/api/v1/academic-years/${year.id}`)
        .send({ status: 'ACTIVE' })
        .expect(409);
      await api(admin)
        .patch(`/api/v1/courses/${course.id}`)
        .send({ status: 'ARCHIVED' })
        .expect(409);
    });

    it('reuses one Subject in multiple independent CourseSubjects', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const first = await createStructure(admin, '2026', '5° A', 'Lenguaje');
      const secondCourse = await post(admin, '/api/v1/courses', {
        academicYearId: first.year.id,
        label: '6° A',
        status: 'ACTIVE',
      });
      const second = await post(admin, '/api/v1/course-subjects', {
        courseId: secondCourse.id,
        subjectId: first.subject.id,
        defaultForCourse: true,
      });

      expect(second.subjectId).toBe(first.subject.id);
      expect(second.courseId).not.toBe(first.courseSubject.courseId);
      expect(
        await prisma.courseSubject.count({
          where: { tenantId: 'tenant-a', subjectId: first.subject.id },
        }),
      ).toBe(2);
    });

    it('supports the tenant-scoped subject association workflow and preserves history', async () => {
      const adminA = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const adminB = await token('tenant-b', 'admin-b', ['TENANT_ADMIN']);
      const base = await createStructure(adminA, '2026', '5° A', 'Lenguaje');
      const secondSubject = await post(adminA, '/api/v1/subjects', {
        name: 'Historia',
      });

      const listed = await api(adminA)
        .get(`/api/v1/course-subjects?courseId=${base.course.id}`)
        .expect(200);
      expect(listed.body.items).toHaveLength(1);
      expect(listed.body.items[0]).toMatchObject({
        courseId: base.course.id,
        subjectId: base.subject.id,
        status: 'ACTIVE',
      });

      const crossTenantRead = await api(adminB)
        .get(`/api/v1/course-subjects?courseId=${base.course.id}`)
        .expect(200);
      expect(crossTenantRead.body.items).toEqual([]);
      await api(adminB)
        .post('/api/v1/course-subjects')
        .send({ courseId: base.course.id, subjectId: secondSubject.id })
        .expect(404);

      await api(adminA)
        .post('/api/v1/course-subjects')
        .send({ courseId: base.course.id, subjectId: base.subject.id })
        .expect(409);

      await patch(adminA, `/api/v1/course-subjects/${base.courseSubject.id}`, {
        status: 'ARCHIVED',
      });
      const replacement = await post(adminA, '/api/v1/course-subjects', {
        courseId: base.course.id,
        subjectId: base.subject.id,
      });
      expect(replacement.id).not.toBe(base.courseSubject.id);
      expect(
        await prisma.courseSubject.count({
          where: {
            tenantId: 'tenant-a',
            courseId: base.course.id,
            subjectId: base.subject.id,
          },
        }),
      ).toBe(2);

      await patch(adminA, `/api/v1/academic-years/${base.year.id}`, {
        status: 'CLOSED',
      });
      await api(adminA)
        .post('/api/v1/course-subjects')
        .send({ courseId: base.course.id, subjectId: secondSubject.id })
        .expect(409);
      await api(adminA)
        .patch(`/api/v1/course-subjects/${replacement.id}`)
        .send({ sortOrder: 2 })
        .expect(409);

      const teacher = await token('tenant-a', 'teacher-user', ['TEACHER']);
      await api(teacher)
        .get(`/api/v1/course-subjects?courseId=${base.course.id}`)
        .expect(403);
      const systemAdmin = await token('tenant-a', 'system-user', [
        'SYSTEM_ADMIN',
      ]);
      await api(systemAdmin)
        .get(`/api/v1/course-subjects?courseId=${base.course.id}`)
        .expect(403);

      identityInternal.sessionResponse = {
        active: false,
        identityUserId: 'admin-a',
        membershipActive: false,
        membershipId: 'membership-tenant-a-admin-a',
        sessionActive: false,
        sessionId: 'session-tenant-a-admin-a',
        tenantId: 'tenant-a',
      };
      await api(adminA).get('/api/v1/academic-preparation/status').expect(403);
    });

    it('allows a pending roster assignment and unlocks learning only on BL settlement', async () => {
      const tenantId = randomUUID();
      const admin = await token(tenantId, 'admin-a', ['TENANT_ADMIN']);
      const studentToken = await token(tenantId, 'student-user', ['STUDENT']);
      const { course, courseSubject, year } = await createStructure(admin, '2027', '4° medio', 'Historia');
      const student = await createStudent(admin, 'Elena', 'Sintética');
      await link(admin, 'students', student.id, 'student-user');
      const config = application.get(ConfigService);
      config.set('ACADEMIC_ENROLLMENT_PAYMENT_SCOPES', [`${tenantId}/${year.id}`]);
      const settings = vi.spyOn(
        application.get(FinancialProjectionConfigService),
        'publisherConfiguration',
      ).mockReturnValue({
        baseUrl: 'http://billing.test',
        keyId: 'synthetic-key',
        token: 'synthetic-billing-token',
        timeoutMs: 1000,
        maxAttempts: 1,
        retryScheduleSeconds: [1],
      });
      try {
        const enrollment = await post(admin, '/api/v1/course-enrollments', {
          studentId: student.id,
          courseId: course.id,
        });
        expect(enrollment.paymentConfirmation).toBe('PENDING_PAYMENT');
        await post(admin, '/api/v1/student-subject-enrollments', {
          studentId: student.id,
          courseSubjectId: courseSubject.id,
        });
        const roster = await api(admin).get(`/api/v1/courses/${course.id}/roster`).expect(200);
        expect(roster.body.items[0]).toMatchObject({ enrollmentId: enrollment.id, paymentConfirmation: 'PENDING_PAYMENT' });
        const accessPath = `/api/v1/course-subjects/${courseSubject.id}/learning`;
        await api(studentToken).get(accessPath).expect(403);
        expect(await effectiveIds(admin, student.id)).toEqual([]);
        const reconcile = application.get(EnrollmentPaymentConfirmationService);
        let state = 'DUE';
        let observedAt = '2026-11-27T14:00:00.000Z';
        const billing = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
          Response.json({ data: { observedAt, items: [{ enrollmentId: enrollment.id, state }] } }),
        );
        try {
          await reconcile.reconcile();
          await api(studentToken).get(accessPath).expect(403);
          state = 'PAID';
          observedAt = '2026-11-27T14:01:00.000Z';
          await reconcile.reconcile();
          await api(studentToken).get(accessPath).expect(200);
          state = 'DUE';
          observedAt = '2026-11-27T14:02:00.000Z';
          await reconcile.reconcile();
          observedAt = '2026-11-27T14:01:00.000Z';
          state = 'PAID';
          await reconcile.reconcile();
          const row = await prisma.courseEnrollment.findUniqueOrThrow({
            where: { tenantId_id: { tenantId, id: enrollment.id } },
          });
          expect(row.paymentConfirmation).toBe('PAYMENT_REVIEW');
          await api(studentToken).get(accessPath).expect(200);
        } finally {
          billing.mockRestore();
        }
      } finally {
        settings.mockRestore();
        config.set('ACADEMIC_ENROLLMENT_PAYMENT_SCOPES', []);
      }
    });

    it('resolves default and direct student access once and removes only current access on deactivation', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const base = await createStructure(admin, '2026', '6° A', 'Matemáticas');
      const english = await post(admin, '/api/v1/subjects', { name: 'Inglés' });
      const selective = await post(admin, '/api/v1/course-subjects', {
        courseId: base.course.id,
        subjectId: english.id,
        defaultForCourse: false,
      });
      const student = await createStudent(admin, 'Elena', 'Estévez');
      const enrollment = await post(admin, '/api/v1/course-enrollments', {
        studentId: student.id,
        courseId: base.course.id,
      });

      expect(await effectiveIds(admin, student.id)).toEqual([
        base.courseSubject.id,
      ]);
      const directSelective = await post(
        admin,
        '/api/v1/student-subject-enrollments',
        {
          studentId: student.id,
          courseSubjectId: selective.id,
        },
      );
      const directDefault = await post(
        admin,
        '/api/v1/student-subject-enrollments',
        {
          studentId: student.id,
          courseSubjectId: base.courseSubject.id,
        },
      );
      expect(new Set(await effectiveIds(admin, student.id))).toEqual(
        new Set([base.courseSubject.id, selective.id]),
      );

      await post(
        admin,
        `/api/v1/course-enrollments/${enrollment.id}/deactivate`,
        {},
      );
      expect(new Set(await effectiveIds(admin, student.id))).toEqual(
        new Set([base.courseSubject.id, selective.id]),
      );
      await post(
        admin,
        `/api/v1/student-subject-enrollments/${directDefault.id}/deactivate`,
        {},
      );
      await post(
        admin,
        `/api/v1/student-subject-enrollments/${directSelective.id}/deactivate`,
        {},
      );
      expect(await effectiveIds(admin, student.id)).toEqual([]);
      expect(await prisma.courseEnrollment.count()).toBe(1);
      expect(await prisma.studentSubjectEnrollment.count()).toBe(2);
    });

    it('limits teachers to active CourseSubject assignments while allowing co-teachers', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const first = await createStructure(admin, '2026', '5° A', 'Matemáticas');
      const language = await post(admin, '/api/v1/subjects', {
        name: 'Lenguaje',
      });
      const second = await post(admin, '/api/v1/course-subjects', {
        courseId: first.course.id,
        subjectId: language.id,
        defaultForCourse: true,
      });
      const teacherA = await createTeacher(admin, 'Andrea', 'Álvarez');
      const teacherB = await createTeacher(admin, 'Bruno', 'Bustos');
      await link(admin, 'teachers', teacherA.id, 'teacher-user-a');
      await link(admin, 'teachers', teacherB.id, 'teacher-user-b');
      await post(admin, '/api/v1/course-subject-teachers', {
        courseSubjectId: first.courseSubject.id,
        teacherIds: [teacherA.id, teacherB.id],
      });

      const teacherToken = await token('tenant-a', 'teacher-user-a', [
        'TEACHER',
      ]);
      const assigned = await api(teacherToken)
        .get('/api/v1/teacher-context/course-subjects')
        .expect(200);
      expect(assigned.body.map((item: { id: string }) => item.id)).toEqual([
        first.courseSubject.id,
      ]);
      await api(teacherToken)
        .get(`/api/v1/course-subjects/${second.id}/roster`)
        .expect(403);

      const coTeachers = await api(admin)
        .get(`/api/v1/course-subjects/${first.courseSubject.id}/teachers`)
        .expect(200);
      expect(coTeachers.body).toHaveLength(2);
    });

    it('lets an assigned teacher see only the effective roster and deduplicates access paths', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const base = await createStructure(admin, '2026', '5° A', 'Ciencias');
      const teacher = await createTeacher(admin, 'Teresa', 'Torres');
      await link(admin, 'teachers', teacher.id, 'teacher-user');
      await post(admin, '/api/v1/course-subject-teachers', {
        courseSubjectId: base.courseSubject.id,
        teacherIds: [teacher.id],
      });
      const student = await createStudent(admin, 'Sofía', 'Silva');
      await post(admin, '/api/v1/course-enrollments', {
        studentId: student.id,
        courseId: base.course.id,
      });
      await post(admin, '/api/v1/student-subject-enrollments', {
        studentId: student.id,
        courseSubjectId: base.courseSubject.id,
      });

      const teacherToken = await token('tenant-a', 'teacher-user', ['TEACHER']);
      const roster = await api(teacherToken)
        .get(`/api/v1/course-subjects/${base.courseSubject.id}/roster`)
        .expect(200);
      expect(roster.body).toHaveLength(1);
      expect(roster.body[0]).toMatchObject({
        access: ['COURSE_DEFAULT', 'DIRECT'],
        student: { id: student.id },
      });
    });

    it('gives a student only self context and proves an Identity link alone grants no subject access', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const base = await createStructure(admin, '2026', '5° A', 'Historia');
      const student = await createStudent(admin, 'Isidora', 'Ibarra');
      const other = await createStudent(admin, 'Otra', 'Persona');
      await link(admin, 'students', student.id, 'student-user');
      const studentToken = await token('tenant-a', 'student-user', ['STUDENT']);

      const profile = await api(studentToken)
        .get('/api/v1/student-context/profile')
        .expect(200);
      expect(profile.body.id).toBe(student.id);
      await api(studentToken).get(`/api/v1/students/${other.id}`).expect(403);
      const empty = await api(studentToken)
        .get('/api/v1/student-context/course-subjects')
        .expect(200);
      expect(empty.body).toEqual([]);

      await post(admin, '/api/v1/course-enrollments', {
        studentId: student.id,
        courseId: base.course.id,
      });
      const effective = await api(studentToken)
        .get('/api/v1/student-context/course-subjects')
        .expect(200);
      expect(effective.body.map((item: { id: string }) => item.id)).toEqual([
        base.courseSubject.id,
      ]);
    });

    it('denies teacher administration, stale link context, and SYSTEM_ADMIN support access', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const student = await createStudent(admin, 'Alicia', 'Auditada');
      const teacherToken = await token('tenant-a', 'teacher-user', ['TEACHER']);
      await api(teacherToken)
        .post('/api/v1/subjects')
        .send({ name: 'Arte' })
        .expect(403);

      identityInternal.sessionResponse = {
        active: false,
        identityUserId: 'admin-a',
        membershipActive: false,
        membershipId: 'membership-tenant-a-admin-a',
        sessionActive: false,
        sessionId: 'session-tenant-a-admin-a',
        tenantId: 'tenant-a',
      };
      await api(admin)
        .put(`/api/v1/students/${student.id}/identity-link`)
        .send({ identityUserId: 'student-user' })
        .expect(403);

      const systemAdmin = await token('tenant-a', 'system-user', [
        'SYSTEM_ADMIN',
      ]);
      await api(systemAdmin).get('/api/v1/students').expect(403);
      expect(
        audit.events.some((event) => event.resourceId === student.id),
      ).toBe(true);
      expect(
        audit.events.every((event) => event.context.requestId.length > 0),
      ).toBe(true);
    });

    it('enforces active uniqueness in PostgreSQL while preserving inactive history', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const base = await createStructure(admin, '2026', '5° A', 'Música');
      const student = await createStudent(admin, 'Mario', 'Muñoz');
      const teacher = await createTeacher(admin, 'Tamara', 'Tapia');
      await api(admin)
        .post('/api/v1/course-subjects')
        .send({
          courseId: base.course.id,
          subjectId: base.subject.id,
          defaultForCourse: true,
        })
        .expect(409);
      const first = await post(admin, '/api/v1/course-enrollments', {
        studentId: student.id,
        courseId: base.course.id,
      });
      await api(admin)
        .post('/api/v1/course-enrollments')
        .send({ studentId: student.id, courseId: base.course.id })
        .expect(409);
      await post(admin, '/api/v1/student-subject-enrollments', {
        studentId: student.id,
        courseSubjectId: base.courseSubject.id,
      });
      await api(admin)
        .post('/api/v1/student-subject-enrollments')
        .send({
          studentId: student.id,
          courseSubjectId: base.courseSubject.id,
        })
        .expect(409);
      await post(admin, '/api/v1/course-subject-teachers', {
        courseSubjectId: base.courseSubject.id,
        teacherIds: [teacher.id],
      });
      await api(admin)
        .post('/api/v1/course-subject-teachers')
        .send({
          courseSubjectId: base.courseSubject.id,
          teacherIds: [teacher.id],
        })
        .expect(409);
      await post(
        admin,
        `/api/v1/course-enrollments/${first.id}/deactivate`,
        {},
      );
      await post(admin, '/api/v1/course-enrollments', {
        studentId: student.id,
        courseId: base.course.id,
      });
      expect(await prisma.courseEnrollment.count()).toBe(2);
      expect(
        await prisma.courseEnrollment.count({ where: { status: 'ACTIVE' } }),
      ).toBe(1);
    });

    it('lists inconsistent active enrollments and lets an admin close them, even in an archived course', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const adminB = await token('tenant-b', 'admin-b', ['TENANT_ADMIN']);
      const teacher = await token('tenant-a', 'teacher-a', ['TEACHER']);
      const base = await createStructure(admin, '2026', '7° A', 'Historia');
      const testCourse = await post(admin, '/api/v1/courses', {
        academicYearId: base.year.id,
        label: 'TEST-ONLY 7° B',
        status: 'ACTIVE',
      });
      const healthy = await createStudent(admin, 'Sara', 'Sana');
      const leaving = await createStudent(admin, 'Ivo', 'Inactivo');
      const archivedOnly = await createStudent(admin, 'Ana', 'Archivada');
      const healthyEnrollment = await post(
        admin,
        '/api/v1/course-enrollments',
        {
          studentId: healthy.id,
          courseId: base.course.id,
        },
      );
      const leavingEnrollment = await post(
        admin,
        '/api/v1/course-enrollments',
        {
          studentId: leaving.id,
          courseId: testCourse.id,
        },
      );
      const archivedEnrollment = await post(
        admin,
        '/api/v1/course-enrollments',
        { studentId: archivedOnly.id, courseId: testCourse.id },
      );
      await post(admin, `/api/v1/students/${leaving.id}/inactivate`, {});
      await patch(admin, `/api/v1/courses/${testCourse.id}`, {
        status: 'ARCHIVED',
      });

      const first = await api(admin)
        .get('/api/v1/course-enrollments/inconsistent?limit=1')
        .expect(200);
      expect(first.body.totalCount).toBe(2);
      expect(first.body.items).toHaveLength(1);
      expect(first.body.nextCursor).not.toBeNull();
      const second = await api(admin)
        .get(
          `/api/v1/course-enrollments/inconsistent?limit=1&cursor=${first.body.nextCursor}`,
        )
        .expect(200);
      const listed = [...first.body.items, ...second.body.items];
      expect(
        listed
          .map((item: { enrollmentId: string }) => item.enrollmentId)
          .sort(),
      ).toEqual([leavingEnrollment.id, archivedEnrollment.id].sort());
      expect(
        listed.find(
          (item: { enrollmentId: string }) =>
            item.enrollmentId === leavingEnrollment.id,
        ),
      ).toMatchObject({
        sourceManaged: false,
        reasons: ['STUDENT_INACTIVE', 'COURSE_ARCHIVED'],
        course: { label: 'TEST-ONLY 7° B', status: 'ARCHIVED' },
        academicYear: { label: '2026', status: 'ACTIVE' },
      });
      expect(JSON.stringify(listed)).not.toMatch(/nationalId|email/);

      await api(adminB)
        .get('/api/v1/course-enrollments/inconsistent')
        .expect(200)
        .expect(({ body }) => expect(body.totalCount).toBe(0));
      await api(adminB)
        .post(`/api/v1/course-enrollments/${archivedEnrollment.id}/deactivate`)
        .send({})
        .expect(404);
      await api(teacher)
        .get('/api/v1/course-enrollments/inconsistent')
        .expect(403);

      const closed = await post(
        admin,
        `/api/v1/course-enrollments/${archivedEnrollment.id}/deactivate`,
        {},
      );
      expect(closed).toMatchObject({ status: 'INACTIVE' });
      await post(
        admin,
        `/api/v1/course-enrollments/${archivedEnrollment.id}/deactivate`,
        {},
      );
      expect(
        audit.events.filter(
          (event) =>
            event.action === 'COURSE_ENROLLMENT_DEACTIVATED' &&
            event.resourceId === archivedEnrollment.id,
        ),
      ).toHaveLength(1);
      await api(admin)
        .post('/api/v1/course-enrollments')
        .send({ studentId: archivedOnly.id, courseId: testCourse.id })
        .expect(409);

      await patch(admin, `/api/v1/academic-years/${base.year.id}`, {
        status: 'CLOSED',
      });
      await api(admin)
        .post(`/api/v1/course-enrollments/${leavingEnrollment.id}/deactivate`)
        .send({})
        .expect(409);
      expect(
        (
          await api(admin)
            .get('/api/v1/course-enrollments/inconsistent')
            .expect(200)
        ).body.totalCount,
      ).toBe(1);
      expect(
        await prisma.courseEnrollment.findUniqueOrThrow({
          where: {
            tenantId_id: { tenantId: 'tenant-a', id: healthyEnrollment.id },
          },
          select: { status: true },
        }),
      ).toEqual({ status: 'ACTIVE' });
    });

    it('summarizes a year and prepares the next one by copying its courses as drafts', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const adminB = await token('tenant-b', 'admin-b', ['TENANT_ADMIN']);
      const teacher = await token('tenant-a', 'teacher-a', ['TEACHER']);
      const base = await createStructure(
        admin,
        '2026',
        '1° Básico A',
        'Lenguaje',
      );
      await post(admin, '/api/v1/courses', {
        academicYearId: base.year.id,
        label: '2° Básico A',
        status: 'ACTIVE',
      });
      const retired = await post(admin, '/api/v1/courses', {
        academicYearId: base.year.id,
        label: 'Taller cerrado',
        status: 'ACTIVE',
      });
      await patch(admin, `/api/v1/courses/${retired.id}`, {
        status: 'ARCHIVED',
      });
      const student = await createStudent(admin, 'Ana', 'Año');
      await post(admin, '/api/v1/course-enrollments', {
        studentId: student.id,
        courseId: base.course.id,
      });

      const overview = await api(admin)
        .get(`/api/v1/academic-years/${base.year.id}/overview`)
        .expect(200);
      expect(overview.body).toEqual({
        academicYearId: base.year.id,
        courses: { draft: 0, active: 2, archived: 1 },
        activeEnrollments: 1,
        sourceManagedActiveEnrollments: 0,
        paymentConfirmation: {
          confirmed: 0,
          pendingPayment: 0,
          paymentReview: 0,
          unset: 1,
        },
        activeTeachers: 0,
        identificationPendingStudents: 0,
        inconsistentEnrollments: 0,
      });

      const next = await post(admin, '/api/v1/academic-years', {
        label: '2027',
        startDate: '2027-03-01',
        endDate: '2027-12-15',
      });
      await post(admin, '/api/v1/courses', {
        academicYearId: next.id,
        label: '1° básico a ',
      });

      const preview = await post(
        admin,
        `/api/v1/academic-years/${next.id}/courses/copy`,
        { sourceAcademicYearId: base.year.id, dryRun: true },
      );
      expect(preview).toMatchObject({
        dryRun: true,
        toCreate: ['2° Básico A'],
        alreadyPresent: ['1° Básico A'],
        createdCount: 0,
      });
      expect(
        await prisma.course.count({ where: { academicYearId: next.id } }),
      ).toBe(1);

      const copied = await post(
        admin,
        `/api/v1/academic-years/${next.id}/courses/copy`,
        { sourceAcademicYearId: base.year.id },
      );
      expect(copied).toMatchObject({ dryRun: false, createdCount: 1 });
      const repeated = await post(
        admin,
        `/api/v1/academic-years/${next.id}/courses/copy`,
        { sourceAcademicYearId: base.year.id },
      );
      expect(repeated).toMatchObject({ toCreate: [], createdCount: 0 });
      const nextCourses = await prisma.course.findMany({
        where: { academicYearId: next.id },
        orderBy: { label: 'asc' },
        select: { label: true, status: true, source: true },
      });
      expect(nextCourses.map((course) => course.label)).toEqual([
        '1° básico a',
        '2° Básico A',
      ]);
      expect(
        nextCourses.every(
          (course) => course.status === 'DRAFT' && course.source === 'MANUAL',
        ),
      ).toBe(true);
      expect(
        audit.events.filter(
          (event) =>
            event.action === 'ACADEMIC_YEAR_COURSES_COPIED' &&
            event.resourceId === next.id,
        ),
      ).toHaveLength(1);

      await api(admin)
        .post(`/api/v1/academic-years/${next.id}/courses/copy`)
        .send({ sourceAcademicYearId: next.id })
        .expect(400);
      await api(adminB)
        .post(`/api/v1/academic-years/${next.id}/courses/copy`)
        .send({ sourceAcademicYearId: base.year.id })
        .expect(404);
      await api(adminB)
        .get(`/api/v1/academic-years/${base.year.id}/overview`)
        .expect(404);
      await api(teacher)
        .get(`/api/v1/academic-years/${base.year.id}/overview`)
        .expect(403);

      await patch(admin, `/api/v1/academic-years/${base.year.id}`, {
        status: 'CLOSED',
      });
      await api(admin)
        .post(`/api/v1/academic-years/${base.year.id}/courses/copy`)
        .send({ sourceAcademicYearId: next.id })
        .expect(409);
    });

    it('lists students with their enrollment of the requested academic year', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const adminB = await token('tenant-b', 'admin-b', ['TENANT_ADMIN']);
      const base = await createStructure(admin, '2026', '3° Básico A', 'Arte');
      const enrolled = await createStudent(admin, 'Ema', 'Matriculada');
      await createStudent(admin, 'Ivo', 'Libre');
      await post(admin, '/api/v1/course-enrollments', {
        studentId: enrolled.id,
        courseId: base.course.id,
      });

      const withYear = await api(admin)
        .get(`/api/v1/students?academicYearId=${base.year.id}`)
        .expect(200);
      const byName = new Map(
        withYear.body.items.map(
          (item: { firstName: string; yearEnrollment: unknown }) => [
            item.firstName,
            item.yearEnrollment,
          ],
        ),
      );
      expect(byName.get('Ema')).toMatchObject({
        courseId: base.course.id,
        courseLabel: '3° Básico A',
      });
      expect(byName.get('Ivo')).toBeNull();

      const withoutYear = await api(admin).get('/api/v1/students').expect(200);
      expect(withoutYear.body.items[0]).not.toHaveProperty('yearEnrollment');
      await api(adminB)
        .get(`/api/v1/students?academicYearId=${base.year.id}`)
        .expect(404);
    });

    it('paginates large course rosters and summarizes the full course', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const base = await createStructure(
        admin,
        '2026',
        '4° Básico A',
        'Lenguaje',
      );
      const students = Array.from({ length: 51 }, (_, index) => ({
        id: randomUUID(),
        tenantId: 'tenant-a',
        firstName: `Estudiante ${index + 1}`,
        lastName: 'Prueba',
        source: 'MANUAL',
        status: 'ACTIVE' as const,
      }));
      await prisma.student.createMany({ data: students });
      await prisma.courseEnrollment.createMany({
        data: students.map((student) => ({
          tenantId: 'tenant-a',
          studentId: student.id,
          courseId: base.course.id,
          source: 'MANUAL',
          status: 'ACTIVE' as const,
        })),
      });

      const firstPage = await api(admin)
        .get(`/api/v1/courses/${base.course.id}/roster`)
        .expect(200);
      expect(firstPage.body).toMatchObject({
        totalCount: 51,
        items: expect.any(Array),
      });
      expect(firstPage.body.items).toHaveLength(50);
      expect(firstPage.body.nextCursor).toEqual(expect.any(String));

      const secondPage = await api(admin)
        .get(
          `/api/v1/courses/${base.course.id}/roster?cursor=${encodeURIComponent(firstPage.body.nextCursor)}`,
        )
        .expect(200);
      expect(secondPage.body.items).toHaveLength(1);
      expect(secondPage.body.nextCursor).toBeNull();

      const summary = await api(admin)
        .get(`/api/v1/courses/${base.course.id}/roster/summary`)
        .expect(200);
      expect(summary.body).toMatchObject({
        sourceCourseId: base.course.id,
        totalCount: 51,
        sourceManagedCount: 0,
        operationAllowed: true,
        maxRosterCount: 10_000,
      });
      expect(summary.body.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    });

    it('reports tenant-scoped student and teacher totals that follow search and status filters', async () => {
      const adminA = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const adminB = await token('tenant-b', 'admin-b', ['TENANT_ADMIN']);
      await createStudent(adminA, 'Ana', 'Registro');
      await createStudent(adminB, 'Berta', 'Registro');
      await createTeacher(adminA, 'Tomás', 'Docente');
      await prisma.student.createMany({
        data: Array.from({ length: 52 }, (_, index) => ({
          tenantId: 'tenant-a',
          firstName: `Sintético ${index + 1}`,
          lastName: index < 3 ? 'Inactivo' : 'Prueba',
          source: 'MANUAL',
          status: index < 3 ? ('INACTIVE' as const) : ('ACTIVE' as const),
        })),
      });
      await prisma.student.createMany({
        data: Array.from({ length: 4 }, (_, index) => ({
          tenantId: 'tenant-b',
          firstName: `Otro ${index + 1}`,
          lastName: 'Prueba',
          source: 'MANUAL',
          status: 'ACTIVE' as const,
        })),
      });

      const firstPage = await api(adminA).get('/api/v1/students').expect(200);
      expect(firstPage.body.totalCount).toBe(53);
      expect(firstPage.body.items).toHaveLength(50);
      expect(firstPage.body.nextCursor).toEqual(expect.any(String));

      const secondPage = await api(adminA)
        .get(
          `/api/v1/students?cursor=${encodeURIComponent(firstPage.body.nextCursor)}`,
        )
        .expect(200);
      expect(secondPage.body.totalCount).toBe(53);
      expect(secondPage.body.items).toHaveLength(3);
      expect(secondPage.body.nextCursor).toBeNull();

      const inactive = await api(adminA)
        .get('/api/v1/students?status=INACTIVE')
        .expect(200);
      expect(inactive.body.totalCount).toBe(3);
      expect(inactive.body.items).toHaveLength(3);

      const searched = await api(adminA)
        .get('/api/v1/students?search=inactivo&status=ACTIVE')
        .expect(200);
      expect(searched.body).toMatchObject({ items: [], totalCount: 0 });

      const otherTenant = await api(adminB).get('/api/v1/students').expect(200);
      expect(otherTenant.body.totalCount).toBe(5);
      expect(
        otherTenant.body.items.every(
          (student: { firstName: string }) =>
            !student.firstName.startsWith('Sintético'),
        ),
      ).toBe(true);

      const teachersA = await api(adminA).get('/api/v1/teachers').expect(200);
      expect(teachersA.body).toMatchObject({ totalCount: 1, nextCursor: null });
      const teachersB = await api(adminB).get('/api/v1/teachers').expect(200);
      expect(teachersB.body).toMatchObject({ items: [], totalCount: 0 });
    });

    it('advances a roster with exceptions, preserves source-managed rows, and replays idempotently', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const source = await createStructure(
        admin,
        '2026',
        '6° Básico A',
        'Matemática',
      );
      const targetYear = await post(admin, '/api/v1/academic-years', {
        label: '2027',
        startDate: '2027-03-01',
        endDate: '2027-12-20',
      });
      const destinations = await Promise.all(
        ['7° Básico A', '6° Básico A', '6° Básico B'].map((label) =>
          post(admin, '/api/v1/courses', {
            academicYearId: targetYear.id,
            label,
            status: 'DRAFT',
          }),
        ),
      );
      const students = await Promise.all(
        ['Ana', 'Berta', 'Camila', 'Daniela', 'Emilia'].map((name) =>
          createStudent(admin, name, 'Prueba'),
        ),
      );
      const sourceEnrollments = await Promise.all(
        students.map((student) =>
          post(admin, '/api/v1/course-enrollments', {
            studentId: student.id,
            courseId: source.course.id,
          }),
        ),
      );

      await prisma.student.update({
        where: { tenantId_id: { tenantId: 'tenant-a', id: students[4]!.id } },
        data: {
          source: 'EDUPAY',
          externalReference: `annual-advancement-student-${students[4]!.id}`,
        },
      });
      await prisma.courseEnrollment.update({
        where: {
          tenantId_id: {
            tenantId: 'tenant-a',
            id: sourceEnrollments[4]!.id,
          },
        },
        data: {
          source: 'EDUPAY',
          externalReference: `annual-advancement-enrollment-${sourceEnrollments[4]!.id}`,
        },
      });

      const rosterSummary = await api(admin)
        .get(`/api/v1/courses/${source.course.id}/roster/summary`)
        .expect(200);
      expect(rosterSummary.body).toMatchObject({
        totalCount: 5,
        sourceManagedCount: 1,
        operationAllowed: true,
      });
      const command = {
        sourceCourseId: source.course.id,
        targetAcademicYearId: targetYear.id,
        defaultTargetCourseId: destinations[0]!.id,
        expectedRosterFingerprint: rosterSummary.body.fingerprint,
        overrides: [
          {
            sourceEnrollmentId: sourceEnrollments[1]!.id,
            targetCourseId: destinations[1]!.id,
            decision: 'REPEAT',
          },
          {
            sourceEnrollmentId: sourceEnrollments[2]!.id,
            targetCourseId: destinations[2]!.id,
            decision: 'TRANSFER',
          },
          {
            sourceEnrollmentId: sourceEnrollments[3]!.id,
            targetCourseId: null,
            decision: 'DEFER',
          },
        ],
      };
      const idempotencyKey = 'academic-promotion-2027-mixed-roster';
      const firstResult = await api(admin)
        .post('/api/v1/course-enrollment-promotions')
        .set('Idempotency-Key', idempotencyKey)
        .send(command)
        .expect(201);
      expect(firstResult.body).toMatchObject({
        sourceCourseId: source.course.id,
        targetAcademicYearId: targetYear.id,
        promotedCount: 1,
        repeatedCount: 1,
        transferredCount: 1,
        deferredCount: 1,
        sourceManagedCount: 1,
      });

      const replay = await api(admin)
        .post('/api/v1/course-enrollment-promotions')
        .set('Idempotency-Key', idempotencyKey)
        .send(command)
        .expect(201);
      expect(replay.body).toEqual(firstResult.body);
      expect(await prisma.courseEnrollment.count()).toBe(8);

      const sourceStates = await Promise.all(
        sourceEnrollments.map((enrollment) =>
          prisma.courseEnrollment.findUniqueOrThrow({
            where: {
              tenantId_id: { tenantId: 'tenant-a', id: enrollment.id },
            },
          }),
        ),
      );
      expect(sourceStates.map(({ status }) => status)).toEqual([
        'INACTIVE',
        'INACTIVE',
        'INACTIVE',
        'ACTIVE',
        'ACTIVE',
      ]);
      expect(sourceStates[4]?.source).toBe('EDUPAY');
      expect(
        await prisma.courseEnrollment.count({
          where: {
            tenantId: 'tenant-a',
            courseId: { in: destinations.map(({ id }) => id) },
            status: 'ACTIVE',
          },
        }),
      ).toBe(3);
    });

    it('resumes a rollover draft and prepares 4th year before closing the current year', async () => {
      const tenantId = randomUUID();
      const admin = await token(tenantId, 'admin-a', ['TENANT_ADMIN']);
      const teacher = await token(tenantId, 'teacher-a', ['TEACHER']);
      const otherAdmin = await token('tenant-b', 'admin-b', ['TENANT_ADMIN']);
      const source = await createStructure(
        admin,
        '2026',
        '3° Medio A',
        'Lenguaje',
      );
      const year = await post(admin, '/api/v1/academic-years', {
        label: '2027',
        startDate: '2027-03-01',
        endDate: '2027-12-20',
      });
      const destination = await post(admin, '/api/v1/courses', {
        academicYearId: year.id,
        label: '4° Medio A',
        status: 'DRAFT',
      });
      const continuing = await createStudent(admin, 'Alicia', 'Sintética');
      const leaving = await createStudent(admin, 'Andrea', 'Sintética');
      const enroll = (studentId: string) =>
        post(admin, '/api/v1/course-enrollments', {
          studentId,
          courseId: source.course.id,
        });
      await enroll(continuing.id);
      const leavingEnrollment = await enroll(leaving.id);
      const preview = await api(admin)
        .get(`/api/v1/courses/${source.course.id}/roster/summary`)
        .expect(200);
      const draftPath = `/api/v1/courses/${source.course.id}/rollover-drafts/${year.id}`;
      const draft = {
        sourceCourseId: source.course.id,
        targetAcademicYearId: year.id,
        defaultTargetCourseId: destination.id,
        expectedRosterFingerprint: preview.body.fingerprint,
        overrides: [
          {
            sourceEnrollmentId: leavingEnrollment.id,
            decision: 'NO_CONTINUE',
            targetCourseId: null,
          },
        ],
      };
      await api(teacher)
        .put(draftPath)
        .send({ expectedRevision: 0, plan: draft })
        .expect(403);
      await api(otherAdmin).get(draftPath).expect(404);
      await api(admin).get(draftPath).expect(200, { draft: null });
      await api(admin)
        .put(draftPath)
        .send({ expectedRevision: 0, plan: draft })
        .expect(200);
      const saved = await api(admin).get(draftPath).expect(200);
      expect(saved.body.draft).toMatchObject({
        revision: 1,
        preparedRevision: null,
        plan: draft,
      });
      await api(admin)
        .put(draftPath)
        .send({ expectedRevision: 0, plan: draft })
        .expect(409);
      expect(await prisma.courseEnrollment.count()).toBe(2);
      expect(await prisma.financialProjectionOutboxEvent.count()).toBe(0);

      const projection = vi
        .spyOn(application.get(FinancialProjectionConfigService), 'enabled')
        .mockReturnValue(true);
      try {
        const prepare = (draftRevision: number, key: string) =>
          api(admin)
            .post('/api/v1/course-enrollment-promotions/prepare')
            .set('Idempotency-Key', key)
            .send({ ...draft, draftRevision });
        await prepare(2, 'prepare-stale').expect(409);
        const prepared = await prepare(1, 'prepare-2027').expect(201);
        expect((await prepare(1, 'prepare-2027').expect(201)).body).toEqual(
          prepared.body,
        );
        const afterPreparation = await api(admin).get(draftPath).expect(200);
        expect(afterPreparation.body.draft.preparedRevision).toBe(1);
        expect(
          await prisma.courseEnrollment.count({
            where: { courseId: source.course.id, status: 'ACTIVE' },
          }),
        ).toBe(2);
        const future = await prisma.courseEnrollment.findMany({
          where: { courseId: destination.id },
        });
        expect(future).toHaveLength(1);
        expect(future[0]?.studentId).toBe(continuing.id);
        const events = await prisma.financialProjectionOutboxEvent.findMany();
        expect(events).toHaveLength(1);
        expect(events[0]?.aggregateId).toBe(future[0]?.id);
        await api(admin)
          .post('/api/v1/course-enrollment-promotions')
          .set('Idempotency-Key', 'finish-2027')
          .send({ ...draft, draftRevision: 1 })
          .expect(201);
        expect(
          await prisma.courseEnrollment.count({
            where: { courseId: destination.id },
          }),
        ).toBe(1);
        expect(
          await prisma.courseEnrollment.count({
            where: { courseId: source.course.id, status: 'ACTIVE' },
          }),
        ).toBe(1);
        await prisma.courseEnrollment.update({
          where: { tenantId_id: { tenantId, id: leavingEnrollment.id } },
          data: { status: 'INACTIVE' },
        });
        const currentRoster = await api(admin)
          .get(`/api/v1/courses/${source.course.id}/roster/summary`)
          .expect(200);
        const obsolete = await api(admin)
          .put(draftPath)
          .send({
            expectedRevision: 1,
            plan: {
              ...draft,
              expectedRosterFingerprint: currentRoster.body.fingerprint,
            },
          })
          .expect(409);
        expect(obsolete.body.error).toMatchObject({
          code: 'COURSE_ROLLOVER_OVERRIDES_OBSOLETE',
          details: [{ field: `overrides.${leavingEnrollment.id}` }],
        });
        identityInternal.sessionResponse = {
          active: false,
          identityUserId: 'admin-a',
          membershipActive: false,
          membershipId: `membership-${tenantId}-admin-a`,
          sessionActive: false,
          sessionId: `session-${tenantId}-admin-a`,
          tenantId,
        };
        await prepare(1, 'prepare-revoked').expect(403);
      } finally {
        projection.mockRestore();
      }
    });

    it('admits a student with RUN and enrollment idempotently without leaking the identifier', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const { course } = await createStructure(
        admin,
        '2026',
        '1° Básico A',
        'Lenguaje',
      );
      // Synthetic sequential RUN, never a real person.
      const command = {
        nationalIdType: 'RUN',
        nationalId: '11.111.111-1',
        firstName: 'Alumna',
        lastName: 'Sintética',
        courseId: course.id,
      };
      const admitted = await api(admin)
        .post('/api/v1/student-admissions')
        .set('Idempotency-Key', 'admission-synthetic-1')
        .send(command)
        .expect(201);
      expect(admitted.body).toMatchObject({
        nationalIdType: 'RUN',
        student: { source: 'MANUAL', status: 'ACTIVE', firstName: 'Alumna' },
        enrollment: { courseId: course.id, source: 'MANUAL', status: 'ACTIVE' },
      });
      expect(admitted.body.enrollment.studentId).toBe(admitted.body.student.id);
      expect(JSON.stringify(admitted.body)).not.toContain('111111111');

      const stored = await prisma.student.findUniqueOrThrow({
        where: {
          tenantId_id: { tenantId: 'tenant-a', id: admitted.body.student.id },
        },
      });
      expect(stored).toMatchObject({
        nationalIdType: 'RUN',
        nationalId: '111111111',
      });

      const replay = await api(admin)
        .post('/api/v1/student-admissions')
        .set('Idempotency-Key', 'admission-synthetic-1')
        .send(command)
        .expect(201);
      expect(replay.body).toEqual(admitted.body);
      expect(await prisma.student.count()).toBe(1);
      expect(await prisma.courseEnrollment.count()).toBe(1);

      await api(admin)
        .post('/api/v1/student-admissions')
        .set('Idempotency-Key', 'admission-synthetic-1')
        .send({ ...command, lastName: 'Distinta' })
        .expect(409);

      const duplicate = await api(admin)
        .post('/api/v1/student-admissions')
        .set('Idempotency-Key', 'admission-synthetic-2')
        .send({ ...command, nationalId: '0111111111', firstName: 'Otra' })
        .expect(409);
      expect(duplicate.body.error.code).toBe('STUDENT_NATIONAL_ID_EXISTS');
      expect(JSON.stringify(duplicate.body)).not.toContain('111111111');
      expect(await prisma.student.count()).toBe(1);

      const lookup = await api(admin)
        .post('/api/v1/student-admissions/lookup')
        .send({ nationalIdType: 'RUN', nationalId: '11111111-1' })
        .expect(200);
      expect(lookup.body.student.id).toBe(admitted.body.student.id);
      const missing = await api(admin)
        .post('/api/v1/student-admissions/lookup')
        .send({ nationalIdType: 'RUN', nationalId: '22.222.222-2' })
        .expect(200);
      expect(missing.body).toEqual({ student: null });

      const listed = await api(admin).get('/api/v1/students').expect(200);
      expect(JSON.stringify(listed.body)).not.toContain('111111111');
      expect(listed.body.items[0]).not.toHaveProperty('nationalId');

      const receipts = await prisma.commandReceipt.findMany({
        where: { tenantId: 'tenant-a', commandName: 'ADMIT_STUDENT' },
      });
      expect(receipts).toHaveLength(1);
      expect(JSON.stringify(receipts)).not.toContain('111111111');
      expect(
        audit.events.filter((event) => event.action === 'STUDENT_ADMITTED'),
      ).toHaveLength(1);
      expect(JSON.stringify(audit.events)).not.toContain('111111111');
    });

    it('holds a provisional roster in Académico and projects it once an admin adds valid identification', async () => {
      const tenantId = randomUUID();
      const admin = await token(tenantId, 'admin-a', ['TENANT_ADMIN']);
      const otherAdmin = await token('tenant-b', 'admin-b', ['TENANT_ADMIN']);
      const teacher = await token(tenantId, 'teacher-a', ['TEACHER']);
      const { course, year } = await createStructure(
        admin,
        '2027',
        '1° Básico A',
        'Lenguaje',
      );
      const { course: otherCourse } = await createStructure(
        otherAdmin,
        '2027',
        '1° Básico A',
        'Lenguaje',
      );
      const projection = vi
        .spyOn(application.get(FinancialProjectionConfigService), 'enabled')
        .mockReturnValue(true);
      const snapshots = application.get(FinancialProjectionProducerService);
      const path = '/api/v1/student-admissions/provisional';
      const first = { firstName: 'Alumna', lastName: 'Ejemplo Uno' };
      const second = { firstName: 'Alumno', lastName: 'Ejemplo Dos' };
      const input = { courseId: course.id, students: [first, second] };
      const submit = (accessToken: string, key: string, data = input) =>
        api(accessToken).post(path).set('Idempotency-Key', key).send(data);
      const identifier = { nationalIdType: 'RUN', nationalId: '11.111.111-1' };
      try {
        await submit(teacher, 'intake-teacher').expect(403);
        await submit(admin, 'intake-cross-tenant', {
          ...input,
          courseId: otherCourse.id,
        }).expect(404);
        await api(admin).post(path).send(input).expect(400);
        await submit(admin, 'intake-input-duplicates', {
          ...input,
          students: [first, first],
        }).expect(400);

        const imported = await submit(admin, 'intake-1').expect(201);
        expect(imported.body).toEqual({ created: 2, previouslyImported: 0 });
        expect((await submit(admin, 'intake-1').expect(201)).body).toEqual(
          imported.body,
        );
        expect(
          (
            await submit(admin, 'intake-2', {
              ...input,
              students: [second, first],
            }).expect(201)
          ).body,
        ).toEqual({ created: 0, previouslyImported: 2 });

        const listed = await api(admin)
          .get('/api/v1/students')
          .query({ academicYearId: year.id })
          .expect(200);
        expect(listed.body.items).toHaveLength(2);
        for (const item of listed.body.items) {
          expect(item).toMatchObject({
            identificationPending: true,
            yearEnrollment: { courseId: course.id },
          });
          expect(item).not.toHaveProperty('nationalId');
        }
        const student = listed.body.items.find(
          (item: { firstName: string }) => item.firstName === first.firstName,
        );
        const nationalIdPath = `/api/v1/students/${student.id}/national-id`;
        const detailsPath = `/api/v1/students/${student.id}/details`;
        await api(teacher).get(detailsPath).expect(403);
        await api(otherAdmin).get(detailsPath).expect(404);
        const details = await api(admin)
          .get(detailsPath)
          .expect('Cache-Control', 'private, no-store')
          .expect(200);
        expect(details.body).toMatchObject({
          id: student.id,
          nationalId: null,
          nationalIdType: null,
          identificationPending: true,
        });
        await api(teacher).put(nationalIdPath).send(identifier).expect(403);
        await api(otherAdmin).put(nationalIdPath).send(identifier).expect(404);
        await api(admin)
          .put(nationalIdPath)
          .send({ ...identifier, nationalId: '11.111.111-2' })
          .expect(400);
        await api(admin)
          .put(`/api/v1/students/${student.id}/identity-link`)
          .send({ identityUserId: 'pending-user' })
          .expect(409);

        // Updating a name reprojects eligible students only.
        await patch(admin, `/api/v1/students/${student.id}`, {
          firstName: 'Alumna Editada',
        });
        expect(await prisma.financialProjectionOutboxEvent.count()).toBe(0);
        await snapshots.startSnapshot(tenantId);
        expect(await prisma.financialProjectionSnapshotItem.count()).toBe(0);

        const completed = await api(admin)
          .put(nationalIdPath)
          .send(identifier)
          .expect(200);
        expect(completed.body).not.toHaveProperty('identificationPending');
        expect(completed.body).not.toHaveProperty('nationalId');
        expect(
          (await api(admin).get(detailsPath).expect(200)).body,
        ).toMatchObject({
          nationalIdType: 'RUN',
          nationalId: '111111111',
        });
        const summary = await api(admin)
          .get(`/api/v1/students/${student.id}`)
          .expect(200);
        expect(summary.body).not.toHaveProperty('nationalId');
        await api(admin).put(nationalIdPath).send(identifier).expect(200);
        const otherStudent = listed.body.items.find(
          (item: { id: string }) => item.id !== student.id,
        );
        const duplicate = await api(admin)
          .put(`/api/v1/students/${otherStudent.id}/national-id`)
          .send(identifier)
          .expect(409);
        expect(duplicate.body.error.code).toBe('STUDENT_NATIONAL_ID_EXISTS');

        const events = await prisma.financialProjectionOutboxEvent.findMany();
        expect(events).toHaveLength(1);
        expect(events[0]?.payload).toMatchObject({
          operation: 'UPSERT',
          academicStudentId: student.id,
          student: {
            nationalIdType: 'RUN',
            nationalId: '111111111',
            firstName: 'Alumna Editada',
          },
        });
        expect(
          await prisma.courseEnrollment.count({
            where: { paymentConfirmation: 'PENDING_PAYMENT' },
          }),
        ).toBe(2);
        await snapshots.startSnapshot(tenantId);
        expect(await prisma.financialProjectionSnapshotItem.count()).toBe(1);
        expect(
          audit.events.filter(
            ({ action }) => action === 'STUDENT_NATIONAL_ID_COMPLETED',
          ),
        ).toHaveLength(1);
        expect(JSON.stringify(audit.events)).not.toContain('111111111');

        const pending = await api(admin)
          .get('/api/v1/students')
          .query({ academicYearId: year.id, identificationPending: 'true' })
          .expect(200);
        expect(pending.body.items.map((item: { id: string }) => item.id)).toEqual(
          [otherStudent.id],
        );

        identityInternal.sessionResponse = {
          active: false,
          identityUserId: 'admin-a',
          membershipActive: false,
          membershipId: `membership-${tenantId}-admin-a`,
          sessionActive: false,
          sessionId: `session-${tenantId}-admin-a`,
          tenantId,
        };
        await submit(admin, 'intake-revoked').expect(403);
        await api(admin)
          .put(`/api/v1/students/${otherStudent.id}/national-id`)
          .send({ nationalIdType: 'IPE', nationalId: 'QA-8910' })
          .expect(403);
      } finally {
        projection.mockRestore();
      }
    });

    it('scopes admission identifiers, courses and permissions to the trusted tenant', async () => {
      const adminA = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const adminB = await token('tenant-b', 'admin-b', ['TENANT_ADMIN']);
      const teacher = await token('tenant-a', 'teacher-user', ['TEACHER']);
      const systemAdmin = await token('tenant-a', 'platform-user', [
        'SYSTEM_ADMIN',
      ]);
      const a = await createStructure(adminA, '2026', '3° Básico A', 'Arte');
      const b = await createStructure(adminB, '2026', '3° Básico A', 'Arte');
      const command = {
        nationalIdType: 'IPE',
        nationalId: 'ab-1234',
        firstName: 'Alumno',
        lastName: 'Provisorio',
      };

      await api(adminA)
        .post('/api/v1/student-admissions')
        .set('Idempotency-Key', 'admission-tenant-a')
        .send({ ...command, courseId: a.course.id })
        .expect(201);
      // The same identifier is independent in another tenant.
      await api(adminB)
        .post('/api/v1/student-admissions')
        .set('Idempotency-Key', 'admission-tenant-b')
        .send({ ...command, courseId: b.course.id })
        .expect(201);
      // A course of another tenant is indistinguishable from not found.
      await api(adminA)
        .post('/api/v1/student-admissions')
        .set('Idempotency-Key', 'admission-cross-tenant')
        .send({ ...command, nationalId: 'CD5678', courseId: b.course.id })
        .expect(404);
      const lookupB = await api(adminB)
        .post('/api/v1/student-admissions/lookup')
        .send({ nationalIdType: 'IPE', nationalId: 'AB1234' })
        .expect(200);
      expect(lookupB.body.student.firstName).toBe('Alumno');
      expect(
        await prisma.student.count({ where: { tenantId: 'tenant-b' } }),
      ).toBe(1);

      for (const accessToken of [teacher, systemAdmin]) {
        await api(accessToken)
          .post('/api/v1/student-admissions')
          .set('Idempotency-Key', 'admission-forbidden')
          .send({ ...command, nationalId: 'EF9012', courseId: a.course.id })
          .expect(403);
        await api(accessToken)
          .post('/api/v1/student-admissions/lookup')
          .send({ nationalIdType: 'IPE', nationalId: 'AB1234' })
          .expect(403);
      }

      await api(adminA)
        .post('/api/v1/student-admissions')
        .send({ ...command, nationalId: 'GH3456', courseId: a.course.id })
        .expect(400);
      await api(adminA)
        .post('/api/v1/student-admissions')
        .set('Idempotency-Key', 'admission-invalid-run')
        .send({
          ...command,
          nationalIdType: 'RUN',
          nationalId: '11.111.111-2',
          courseId: a.course.id,
        })
        .expect(400);
      await api(adminA)
        .post('/api/v1/student-admissions')
        .set('Idempotency-Key', 'admission-client-tenant')
        .send({
          ...command,
          nationalId: 'IJ7890',
          courseId: a.course.id,
          tenantId: 'tenant-b',
        })
        // Client-provided tenant fields are rejected before validation.
        .expect(403);

      await api(adminA)
        .patch(`/api/v1/courses/${a.course.id}`)
        .send({ status: 'ARCHIVED' })
        .expect(200);
      await api(adminA)
        .post('/api/v1/student-admissions')
        .set('Idempotency-Key', 'admission-archived-course')
        .send({ ...command, nationalId: 'KL1234', courseId: a.course.id })
        .expect(409);
      expect(
        await prisma.student.count({ where: { tenantId: 'tenant-a' } }),
      ).toBe(1);
    });

    it('rejects promotion when the roster changes after preview', async () => {
      const admin = await token('tenant-a', 'admin-a', ['TENANT_ADMIN']);
      const source = await createStructure(
        admin,
        '2026',
        '5° Básico A',
        'Historia',
      );
      const targetYear = await post(admin, '/api/v1/academic-years', {
        label: '2027',
        startDate: '2027-03-01',
        endDate: '2027-12-20',
      });
      const destination = await post(admin, '/api/v1/courses', {
        academicYearId: targetYear.id,
        label: '6° Básico A',
        status: 'DRAFT',
      });
      const firstStudent = await createStudent(
        admin,
        'Francisca',
        'Fuentealba',
      );
      await post(admin, '/api/v1/course-enrollments', {
        studentId: firstStudent.id,
        courseId: source.course.id,
      });
      const preview = await api(admin)
        .get(`/api/v1/courses/${source.course.id}/roster/summary`)
        .expect(200);

      const laterStudent = await createStudent(admin, 'Gabriel', 'González');
      await post(admin, '/api/v1/course-enrollments', {
        studentId: laterStudent.id,
        courseId: source.course.id,
      });

      const response = await api(admin)
        .post('/api/v1/course-enrollment-promotions')
        .set('Idempotency-Key', 'academic-promotion-stale-roster')
        .send({
          sourceCourseId: source.course.id,
          targetAcademicYearId: targetYear.id,
          defaultTargetCourseId: destination.id,
          expectedRosterFingerprint: preview.body.fingerprint,
          overrides: [],
        })
        .expect(409);
      expect(response.body.error.code).toBe('COURSE_ROSTER_CHANGED');
      expect(
        await prisma.courseEnrollment.count({
          where: { tenantId: 'tenant-a', courseId: destination.id },
        }),
      ).toBe(0);
      expect(
        await prisma.courseEnrollment.count({
          where: {
            tenantId: 'tenant-a',
            courseId: source.course.id,
            status: 'ACTIVE',
          },
        }),
      ).toBe(2);
    });

    function api(accessToken: string) {
      const server = application.getHttpServer();
      return {
        get: (path: string) =>
          request(server).get(path).auth(accessToken, { type: 'bearer' }),
        patch: (path: string) =>
          request(server).patch(path).auth(accessToken, { type: 'bearer' }),
        post: (path: string) =>
          request(server).post(path).auth(accessToken, { type: 'bearer' }),
        put: (path: string) =>
          request(server).put(path).auth(accessToken, { type: 'bearer' }),
      };
    }

    async function token(
      tenantId: string,
      identityUserId: string,
      roles: Array<'SYSTEM_ADMIN' | 'TENANT_ADMIN' | 'TEACHER' | 'STUDENT'>,
    ): Promise<string> {
      const membershipId = `membership-${tenantId}-${identityUserId}`;
      const sessionId = `session-${tenantId}-${identityUserId}`;
      identityInternal.registerSession({
        identityUserId,
        membershipId,
        sessionId,
        tenantId,
      });
      return fixture.sign({
        membership_id: membershipId,
        roles,
        sid: sessionId,
        sub: identityUserId,
        tenant_id: tenantId,
      });
    }

    async function post(accessToken: string, path: string, body: object) {
      const response = await api(accessToken).post(path).send(body).expect(201);
      return response.body;
    }

    async function patch(accessToken: string, path: string, body: object) {
      const response = await api(accessToken)
        .patch(path)
        .send(body)
        .expect(200);
      return response.body;
    }

    async function createStudent(
      accessToken: string,
      firstName: string,
      lastName: string,
    ) {
      return post(accessToken, '/api/v1/students', { firstName, lastName });
    }

    async function createTeacher(
      accessToken: string,
      firstName: string,
      lastName: string,
    ) {
      return post(accessToken, '/api/v1/teachers', { firstName, lastName });
    }

    async function createStructure(
      accessToken: string,
      yearLabel: string,
      courseLabel: string,
      subjectName: string,
    ) {
      const year = await post(accessToken, '/api/v1/academic-years', {
        label: yearLabel,
        startDate: '2026-03-01',
        endDate: '2026-12-20',
      });
      await patch(accessToken, `/api/v1/academic-years/${year.id}`, {
        status: 'ACTIVE',
      });
      const course = await post(accessToken, '/api/v1/courses', {
        academicYearId: year.id,
        label: courseLabel,
        status: 'ACTIVE',
      });
      const subject = await post(accessToken, '/api/v1/subjects', {
        name: subjectName,
      });
      const courseSubject = await post(accessToken, '/api/v1/course-subjects', {
        courseId: course.id,
        subjectId: subject.id,
        defaultForCourse: true,
      });
      return { course, courseSubject, subject, year };
    }

    async function effectiveIds(accessToken: string, studentId: string) {
      const response = await api(accessToken)
        .get(`/api/v1/students/${studentId}/effective-course-subjects`)
        .expect(200);
      return response.body.map((item: { id: string }) => item.id as string);
    }

    async function link(
      accessToken: string,
      resource: 'students' | 'teachers',
      id: string,
      identityUserId: string,
    ) {
      const response = await api(accessToken)
        .put(`/api/v1/${resource}/${id}/identity-link`)
        .send({ identityUserId })
        .expect(200);
      return response.body;
    }
  },
);
