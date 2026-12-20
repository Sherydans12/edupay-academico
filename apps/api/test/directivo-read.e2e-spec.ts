import { Logger, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  ACADEMIC_AUDIT_PORT,
  CorrelatedAcademicAuditLogger,
  type AcademicAuditEvent,
  type AcademicAuditPort,
} from '../src/academic/academic-audit.port';
import { configureApplication } from '../src/bootstrap/configure-application';
import { PrismaService } from '../src/persistence/prisma.service';
import { IdentityInternalFixture } from './support/identity-internal.fixture';
import { IdentityJwksFixture } from './support/identity-jwks.fixture';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const tenantA = 'directivo-tenant-a';
const tenantB = 'directivo-tenant-b';
// Synthetic identifiers: valid check digits, never used by a real person.
const syntheticRun = '111111111';
const syntheticRunFormatted = '11.111.111-1';

type Roles = Array<'TENANT_ADMIN' | 'DIRECTIVO' | 'TEACHER' | 'STUDENT'>;

describe.runIf(testDatabaseUrl)(
  'DIRECTIVO read-only access (PostgreSQL e2e)',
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
    let ids: Awaited<ReturnType<typeof seed>>;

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
      await clean();
      ids = await seed();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    afterAll(async () => {
      await clean();
      await application.close();
      await identityInternal.close();
      await fixture.close();
      vi.unstubAllEnvs();
    });

    async function clean() {
      // Scoped to this suite's tenants: the database may hold other suites'
      // rows (learning units, notifications...) that must not be touched.
      const own = { tenantId: { in: [tenantA, tenantB] } };
      await prisma.commandReceipt.deleteMany({ where: own });
      await prisma.financialProjectionOutboxEvent.deleteMany({ where: own });
      await prisma.financialProjectionSnapshotItem.deleteMany({
        where: { snapshot: own },
      });
      await prisma.financialProjectionSnapshot.deleteMany({ where: own });
      await prisma.courseSubjectTeacher.deleteMany({ where: own });
      await prisma.studentSubjectEnrollment.deleteMany({ where: own });
      await prisma.courseEnrollment.deleteMany({ where: own });
      await prisma.courseSubject.deleteMany({ where: own });
      await prisma.subject.deleteMany({ where: own });
      await prisma.teacher.deleteMany({ where: own });
      await prisma.student.deleteMany({ where: own });
      await prisma.course.deleteMany({ where: own });
      await prisma.academicYear.deleteMany({ where: own });
      await prisma.tenant.deleteMany({
        where: { id: { in: [tenantA, tenantB] } },
      });
    }

    async function seed() {
      await prisma.tenant.createMany({
        data: [{ id: tenantA }, { id: tenantB }],
      });
      const [year2026, year2027] = await Promise.all([
        prisma.academicYear.create({
          data: {
            tenantId: tenantA,
            label: '2026',
            startDate: new Date('2026-03-01T00:00:00Z'),
            endDate: new Date('2026-12-20T00:00:00Z'),
            status: 'CLOSED',
          },
        }),
        prisma.academicYear.create({
          data: {
            tenantId: tenantA,
            label: '2027',
            startDate: new Date('2027-03-01T00:00:00Z'),
            endDate: new Date('2027-12-20T00:00:00Z'),
            status: 'ACTIVE',
          },
        }),
      ]);
      const yearB = await prisma.academicYear.create({
        data: {
          tenantId: tenantB,
          label: '2027',
          startDate: new Date('2027-03-01T00:00:00Z'),
          endDate: new Date('2027-12-20T00:00:00Z'),
          status: 'ACTIVE',
        },
      });
      const course = (
        academicYearId: string,
        label: string,
        status: 'ACTIVE' | 'ARCHIVED' = 'ACTIVE',
        tenantId = tenantA,
      ) =>
        prisma.course.create({
          data: { tenantId, academicYearId, label, status },
        });
      const first = await course(year2027.id, '1° Básico A');
      const second = await course(year2027.id, '2° Básico A');
      const archived = await course(year2027.id, '3° Básico A', 'ARCHIVED');
      const old = await course(year2026.id, '1° Básico A');
      const courseB = await course(yearB.id, '1° Básico B', 'ACTIVE', tenantB);

      const student = (
        firstName: string,
        lastName: string,
        extra: Record<string, unknown> = {},
        tenantId = tenantA,
      ) =>
        prisma.student.create({
          data: {
            tenantId,
            firstName,
            lastName,
            email: `${firstName}.${lastName}@example.test`
              .toLowerCase()
              .normalize('NFD')
              .replace(/\p{M}/gu, ''),
            ...extra,
          },
        });
      const juan = await student('Juan', 'Pérez', {
        nationalIdType: 'RUN',
        nationalId: syntheticRun,
      });
      const maria = await student('María', 'López');
      const ana = await student('Ana', 'Soto');
      const pedro = await student('Pedro', 'Rojas');
      const luz = await student('Luz', 'Provisional', {
        provisionalIntakeKey: 'a'.repeat(64),
      });
      const ines = await student('Inés', 'Inactiva', { status: 'INACTIVE' });
      const sofia = await student('Sofía', 'Segundo');
      const archivedKid = await student('Aldo', 'Archivado');
      const studentB = await student('Juan', 'Pérez', {}, tenantB);

      const enroll = (
        tenantId: string,
        studentId: string,
        courseId: string,
        extra: Record<string, unknown> = {},
      ) =>
        prisma.courseEnrollment.create({
          data: { tenantId, studentId, courseId, ...extra },
        });
      await enroll(tenantA, juan.id, first.id, {
        paymentConfirmation: 'CONFIRMED',
      });
      await enroll(tenantA, juan.id, old.id, {
        status: 'INACTIVE',
        createdAt: new Date('2026-03-02T00:00:00Z'),
      });
      await enroll(tenantA, maria.id, first.id, {
        paymentConfirmation: 'PENDING_PAYMENT',
      });
      await enroll(tenantA, ana.id, first.id, {
        paymentConfirmation: 'PAYMENT_REVIEW',
      });
      await enroll(tenantA, pedro.id, first.id);
      await enroll(tenantA, luz.id, first.id);
      await enroll(tenantA, ines.id, first.id, {
        paymentConfirmation: 'CONFIRMED',
      });
      await enroll(tenantA, sofia.id, second.id, {
        paymentConfirmation: 'CONFIRMED',
      });
      await enroll(tenantA, archivedKid.id, archived.id);
      await enroll(tenantB, studentB.id, courseB.id, {
        paymentConfirmation: 'CONFIRMED',
      });

      const [math, language] = await Promise.all([
        prisma.subject.create({
          data: { tenantId: tenantA, name: 'Matemática' },
        }),
        prisma.subject.create({
          data: { tenantId: tenantA, name: 'Lenguaje' },
        }),
      ]);
      const mathFirst = await prisma.courseSubject.create({
        data: { tenantId: tenantA, courseId: first.id, subjectId: math.id },
      });
      const languageSecond = await prisma.courseSubject.create({
        data: {
          tenantId: tenantA,
          courseId: second.id,
          subjectId: language.id,
        },
      });
      const languageFirst = await prisma.courseSubject.create({
        data: { tenantId: tenantA, courseId: first.id, subjectId: language.id },
      });
      // Sofía joins Matemática directly; Juan is both inherited and direct.
      await prisma.studentSubjectEnrollment.createMany({
        data: [
          {
            tenantId: tenantA,
            studentId: sofia.id,
            courseSubjectId: mathFirst.id,
          },
          {
            tenantId: tenantA,
            studentId: juan.id,
            courseSubjectId: mathFirst.id,
          },
        ],
      });

      const carla = await prisma.teacher.create({
        data: {
          tenantId: tenantA,
          firstName: 'Carla',
          lastName: 'Docente',
          email: 'carla.docente@example.test',
        },
      });
      await prisma.teacher.create({
        data: {
          tenantId: tenantA,
          firstName: 'Tomás',
          lastName: 'Retirado',
          status: 'INACTIVE',
        },
      });
      await prisma.courseSubjectTeacher.createMany({
        data: [
          {
            tenantId: tenantA,
            teacherId: carla.id,
            courseSubjectId: mathFirst.id,
          },
          {
            tenantId: tenantA,
            teacherId: carla.id,
            courseSubjectId: languageFirst.id,
          },
          {
            tenantId: tenantA,
            teacherId: carla.id,
            courseSubjectId: languageSecond.id,
          },
        ],
      });

      return {
        ana,
        archived,
        carla,
        courseB,
        first,
        juan,
        luz,
        mathFirst,
        second,
        studentB,
        year2026,
        year2027,
        yearB,
      };
    }

    function api(accessToken: string) {
      const server = application.getHttpServer();
      return {
        get: (path: string) =>
          request(server).get(path).auth(accessToken, { type: 'bearer' }),
        post: (path: string) =>
          request(server).post(path).auth(accessToken, { type: 'bearer' }),
        patch: (path: string) =>
          request(server).patch(path).auth(accessToken, { type: 'bearer' }),
        put: (path: string) =>
          request(server).put(path).auth(accessToken, { type: 'bearer' }),
      };
    }

    async function token(
      tenantId: string,
      identityUserId: string,
      roles: Roles,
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

    const directivo = () => token(tenantA, 'directivo-a', ['DIRECTIVO']);

    describe('authorized reads', () => {
      it('serves every endpoint opened by the ADR to DIRECTIVO', async () => {
        const director = api(await directivo());
        const base = '/api/v1';
        const paths = [
          '/tenant',
          '/academic-preparation/status',
          '/academic-years',
          `/academic-years/${ids.year2027.id}`,
          `/academic-years/${ids.year2027.id}/overview`,
          `/academic-years/${ids.year2027.id}/enrollment-summary`,
          '/courses',
          `/courses/${ids.first.id}`,
          `/courses/${ids.first.id}/roster`,
          `/courses/${ids.first.id}/roster/summary`,
          '/students',
          `/students/${ids.juan.id}`,
          `/students/${ids.juan.id}/details`,
          `/students/${ids.juan.id}/enrollments`,
          `/students/${ids.juan.id}/effective-course-subjects`,
          '/teachers',
          `/teachers/${ids.carla.id}`,
          `/teachers/${ids.carla.id}/course-subjects`,
          '/subjects',
          '/course-subjects',
          `/course-subjects/${ids.mathFirst.id}/teachers`,
          '/course-enrollments/inconsistent',
          '/tenant/operational-profile',
        ];
        for (const path of paths) {
          const response = await director.get(`${base}${path}`);
          expect(response.status, path).toBe(200);
        }
        const subjects = await director.get(`${base}/subjects`).expect(200);
        await director
          .get(`${base}/subjects/${subjects.body.items[0].id}`)
          .expect(200);
        await director
          .post(`${base}/student-admissions/lookup`)
          .send({ nationalIdType: 'RUN', nationalId: syntheticRunFormatted })
          .expect(200);
      });

      it('keeps the tenant administrator working on the same endpoints', async () => {
        const admin = api(await token(tenantA, 'admin-a', ['TENANT_ADMIN']));
        await admin.get('/api/v1/students').expect(200);
        await admin
          .get(`/api/v1/students/${ids.juan.id}/details`)
          .expect('Cache-Control', 'private, no-store')
          .expect(200);
        await admin
          .get(`/api/v1/academic-years/${ids.year2027.id}/overview`)
          .expect(200);
      });
    });

    describe('mutations and closed areas', () => {
      it('answers 403 to DIRECTIVO on every mutation and changes nothing', async () => {
        const director = api(await directivo());
        const uuid = ids.juan.id;
        const mutations: Array<[string, string, object?]> = [
          [
            'post',
            '/academic-years',
            { label: 'X', startDate: '2028-03-01', endDate: '2028-12-01' },
          ],
          ['patch', `/academic-years/${ids.year2027.id}`, { label: 'Hack' }],
          [
            'post',
            `/academic-years/${ids.year2027.id}/courses/copy`,
            { sourceAcademicYearId: ids.year2026.id },
          ],
          [
            'post',
            '/courses',
            { academicYearId: ids.year2027.id, label: 'Hack' },
          ],
          ['patch', `/courses/${ids.first.id}`, { label: 'Hack' }],
          ['post', '/students', { firstName: 'Hack', lastName: 'Hack' }],
          ['patch', `/students/${uuid}`, { firstName: 'Hack' }],
          ['post', `/students/${uuid}/activate`],
          ['post', `/students/${uuid}/inactivate`],
          ['put', `/students/${uuid}/identity-link`, { identityUserId: 'x' }],
          [
            'put',
            `/students/${uuid}/national-id`,
            { nationalIdType: 'RUN', nationalId: syntheticRunFormatted },
          ],
          ['post', '/teachers', { firstName: 'Hack', lastName: 'Hack' }],
          ['patch', `/teachers/${ids.carla.id}`, { firstName: 'Hack' }],
          ['post', `/teachers/${ids.carla.id}/activate`],
          ['post', `/teachers/${ids.carla.id}/inactivate`],
          [
            'put',
            `/teachers/${ids.carla.id}/identity-link`,
            { identityUserId: 'x' },
          ],
          ['post', '/subjects', { name: 'Hack' }],
          ['patch', `/subjects/${ids.mathFirst.subjectId}`, { name: 'Hack' }],
          [
            'post',
            '/course-subjects',
            { courseId: ids.first.id, subjectId: ids.mathFirst.subjectId },
          ],
          ['patch', `/course-subjects/${ids.mathFirst.id}`, { sortOrder: 9 }],
          ['post', '/student-admissions', {}],
          ['post', '/student-admissions/provisional', {}],
          [
            'post',
            '/course-enrollments',
            { studentId: uuid, courseId: ids.second.id },
          ],
          ['post', '/course-enrollment-promotions', {}],
          ['post', '/course-enrollment-promotions/prepare', {}],
          [
            'put',
            `/courses/${ids.first.id}/rollover-drafts/${ids.year2026.id}`,
            {},
          ],
          ['post', `/course-enrollments/${uuid}/deactivate`],
          [
            'post',
            '/student-subject-enrollments',
            { studentId: uuid, courseSubjectId: ids.mathFirst.id },
          ],
          ['post', `/student-subject-enrollments/${uuid}/deactivate`],
          [
            'post',
            '/course-subject-teachers',
            { courseSubjectId: ids.mathFirst.id, teacherIds: [ids.carla.id] },
          ],
          ['post', `/course-subject-teachers/${uuid}/deactivate`],
          ['patch', '/tenant/operational-profile', {}],
        ];
        const before = await snapshot();
        for (const [method, path, body] of mutations) {
          const call = director[method as 'post'](`/api/v1${path}`);
          const response = await (body ? call.send(body) : call);
          expect(response.status, `${method.toUpperCase()} ${path}`).toBe(403);
        }
        expect(await snapshot()).toEqual(before);
        expect(audit.events).toEqual([]);
      });

      it('answers 403 on the rollover draft, DIE and the personal contexts', async () => {
        const director = api(await directivo());
        const closed = [
          `/courses/${ids.first.id}/rollover-drafts/${ids.year2026.id}`,
          '/die/access',
          '/die/members',
          '/die/students',
          '/die/student-candidates',
          '/die/actions',
          `/die/students/${ids.juan.id}/journal`,
          `/die/students/${ids.juan.id}/support-episodes`,
          `/die/students/${ids.juan.id}/export.pdf`,
          '/student-context/profile',
          '/student-context/course-subjects',
          '/teacher-context/course-subjects',
          `/course-subjects/${ids.mathFirst.id}/roster`,
        ];
        for (const path of closed) {
          const response = await director.get(`/api/v1${path}`);
          expect(response.status, path).toBe(403);
        }
      });

      it('does not let a teacher or a student use the new read endpoints', async () => {
        for (const roles of [['TEACHER'], ['STUDENT']] as Roles[]) {
          const actor = api(await token(tenantA, `other-${roles[0]}`, roles));
          for (const path of [
            `/students/${ids.juan.id}/enrollments`,
            `/teachers/${ids.carla.id}/course-subjects`,
            `/academic-years/${ids.year2027.id}/enrollment-summary`,
            `/students/${ids.juan.id}/details`,
          ]) {
            expect((await actor.get(`/api/v1${path}`)).status, path).toBe(403);
          }
        }
      });
    });

    describe('tenant isolation and revoked contexts', () => {
      it('rejects a selector for another tenant and never reads its records', async () => {
        const director = api(await directivo());
        await director
          .get('/api/v1/students')
          .set('x-tenant-id', tenantB)
          .expect(403);
        await director
          .get('/api/v1/students')
          .query({ tenantId: tenantB })
          .expect(403);
        await director
          .post('/api/v1/student-admissions/lookup')
          .send({
            tenantId: tenantB,
            nationalIdType: 'RUN',
            nationalId: syntheticRunFormatted,
          })
          .expect(403);
        // A record of tenant B is invisible, not forbidden: 404 by tenant scope.
        for (const path of [
          `/students/${ids.studentB.id}`,
          `/students/${ids.studentB.id}/details`,
          `/students/${ids.studentB.id}/enrollments`,
          `/courses/${ids.courseB.id}`,
          `/courses/${ids.courseB.id}/roster`,
          `/academic-years/${ids.yearB.id}/enrollment-summary`,
        ]) {
          expect((await director.get(`/api/v1${path}`)).status, path).toBe(404);
        }
        const listed = await director.get('/api/v1/students').expect(200);
        expect(JSON.stringify(listed.body)).not.toContain(ids.studentB.id);
      });

      it.each([
        [
          'details',
          (id: string) => ({
            method: 'get',
            path: `/api/v1/students/${id}/details`,
          }),
        ],
        [
          'lookup',
          () => ({ method: 'post', path: '/api/v1/student-admissions/lookup' }),
        ],
        [
          'preparation status',
          () => ({
            method: 'get',
            path: '/api/v1/academic-preparation/status',
          }),
        ],
      ])(
        'rejects a revoked session or membership on %s',
        async (_name, build) => {
          const director = api(await directivo());
          const target = build(ids.juan.id);
          identityInternal.sessionResponse = {
            active: false,
            identityUserId: 'directivo-a',
            membershipActive: false,
            membershipId: `membership-${tenantA}-directivo-a`,
            sessionActive: false,
            sessionId: `session-${tenantA}-directivo-a`,
            tenantId: tenantA,
          };
          const call = director[target.method as 'get'](target.path);
          const response = await (target.method === 'post'
            ? call.send({
                nationalIdType: 'RUN',
                nationalId: syntheticRunFormatted,
              })
            : call);
          expect(response.status).toBe(403);
          expect(JSON.stringify(response.body)).not.toContain(syntheticRun);
          expect(audit.events).toEqual([]);
        },
      );
    });

    describe('RUN/IPE exposure', () => {
      it('audits the reveal without the identifier and forbids caching', async () => {
        const director = api(await directivo());
        const response = await director
          .get(`/api/v1/students/${ids.juan.id}/details`)
          .expect('Cache-Control', 'private, no-store')
          .expect(200);
        expect(response.body).toMatchObject({
          id: ids.juan.id,
          nationalIdType: 'RUN',
          nationalId: syntheticRun,
        });

        expect(audit.events).toHaveLength(1);
        const [event] = audit.events;
        expect(event).toMatchObject({
          action: 'STUDENT_NATIONAL_ID_REVEALED',
          resourceId: ids.juan.id,
          resourceType: 'Student',
        });
        expect(event!.context.principal.identityUserId).toBe('directivo-a');
        const serialized = JSON.stringify(event);
        for (const forbidden of [
          syntheticRun,
          syntheticRunFormatted,
          'Juan',
          'Pérez',
          'juan.perez@example.test',
        ]) {
          expect(serialized).not.toContain(forbidden);
        }

        // The real audit sink writes only ids: replay the event through it.
        const lines: unknown[] = [];
        vi.spyOn(Logger.prototype, 'log').mockImplementation((message) => {
          lines.push(message);
        });
        await new CorrelatedAcademicAuditLogger().record(event!);
        expect(lines).toHaveLength(1);
        expect(JSON.stringify(lines)).not.toContain(syntheticRun);
        expect(lines[0]).toMatchObject({
          action: 'STUDENT_NATIONAL_ID_REVEALED',
          actorIdentityUserId: 'directivo-a',
          resourceId: ids.juan.id,
          tenantId: tenantA,
        });
      });

      it('does not audit a record that does not exist', async () => {
        const director = api(await directivo());
        await director
          .get(`/api/v1/students/${ids.studentB.id}/details`)
          .expect(404);
        expect(audit.events).toEqual([]);
      });

      it('looks up an exact identifier from the body, audited and uncached', async () => {
        const director = api(await directivo());
        const found = await director
          .post('/api/v1/student-admissions/lookup')
          .send({ nationalIdType: 'RUN', nationalId: syntheticRunFormatted })
          .expect('Cache-Control', 'private, no-store')
          .expect(200);
        expect(found.body.student).toMatchObject({ id: ids.juan.id });
        expect(found.body.student).not.toHaveProperty('nationalId');

        const missing = await director
          .post('/api/v1/student-admissions/lookup')
          .send({ nationalIdType: 'RUN', nationalId: '12.345.678-5' })
          .expect(200);
        expect(missing.body).toEqual({ student: null });

        expect(audit.events.map((event) => event.action)).toEqual([
          'STUDENT_NATIONAL_ID_LOOKED_UP',
          'STUDENT_NATIONAL_ID_LOOKED_UP',
        ]);
        expect(audit.events.map((event) => event.summary)).toEqual([
          { found: true },
          { found: false },
        ]);
        const serialized = JSON.stringify(audit.events);
        expect(serialized).not.toContain(syntheticRun);
        expect(serialized).not.toContain('12345678');
      });

      it('never matches a RUN/IPE through the GET search', async () => {
        const director = api(await directivo());
        for (const search of [
          syntheticRun,
          syntheticRunFormatted,
          '11111111',
        ]) {
          const response = await director
            .get('/api/v1/students')
            .query({ search })
            .expect(200);
          expect(response.body.items, search).toEqual([]);
        }
        const roster = await director
          .get(`/api/v1/courses/${ids.first.id}/roster`)
          .query({ search: syntheticRun })
          .expect(200);
        expect(roster.body.items).toEqual([]);
      });
    });

    describe('tokenized search', () => {
      it('finds a person by first and last name in any order', async () => {
        const director = api(await directivo());
        for (const search of [
          'Juan Pérez',
          'pérez   juan',
          'JUAN pé',
          '  juan  ',
        ]) {
          const response = await director
            .get('/api/v1/students')
            .query({ search })
            .expect(200);
          expect(
            response.body.items.map((item: { id: string }) => item.id),
            search,
          ).toEqual([ids.juan.id]);
        }
        const teachers = await director
          .get('/api/v1/teachers')
          .query({ search: 'carla docente' })
          .expect(200);
        expect(teachers.body.items).toHaveLength(1);
        await director
          .get('/api/v1/teachers')
          .query({ search: 'carla retirado' })
          .expect(200)
          .expect((response) => expect(response.body.items).toEqual([]));
      });

      it('accepts six words and rejects seven with 400', async () => {
        const director = api(await directivo());
        await director
          .get('/api/v1/students')
          .query({ search: 'uno dos tres cuatro cinco seis' })
          .expect(200);
        for (const path of ['/students', '/teachers', '/courses']) {
          await director
            .get(`/api/v1${path}`)
            .query({ search: 'uno dos tres cuatro cinco seis siete' })
            .expect(400);
        }
        await director
          .get(`/api/v1/courses/${ids.first.id}/roster`)
          .query({ search: 'uno dos tres cuatro cinco seis siete' })
          .expect(400);
        await director
          .get('/api/v1/students')
          .query({ search: 'x'.repeat(161) })
          .expect(400);
      });

      it('searches courses by label tokens', async () => {
        const director = api(await directivo());
        const response = await director
          .get('/api/v1/courses')
          .query({ academicYearId: ids.year2027.id, search: 'básico 2°' })
          .expect(200);
        expect(
          response.body.items.map((item: { id: string }) => item.id),
        ).toEqual([ids.second.id]);
      });
    });

    describe('filters', () => {
      it('filters students by course and payment confirmation', async () => {
        const director = api(await directivo());
        const byConfirmation = async (paymentConfirmation: string) => {
          const response = await director
            .get('/api/v1/students')
            .query({ courseId: ids.first.id, paymentConfirmation })
            .expect(200);
          return response.body.items.map(
            (item: { firstName: string }) => item.firstName,
          );
        };
        expect(await byConfirmation('CONFIRMED')).toEqual(['Juan', 'Inés']);
        expect(await byConfirmation('PENDING_PAYMENT')).toEqual(['María']);
        expect(await byConfirmation('PAYMENT_REVIEW')).toEqual(['Ana']);
        expect(await byConfirmation('UNSET')).toEqual(['Pedro', 'Luz']);

        const year = await director
          .get('/api/v1/students')
          .query({
            academicYearId: ids.year2027.id,
            courseId: ids.first.id,
            paymentConfirmation: 'CONFIRMED',
          })
          .expect(200);
        expect(year.body.totalCount).toBe(2);
        expect(year.body.items[0].yearEnrollment).toMatchObject({
          courseId: ids.first.id,
          paymentConfirmation: 'CONFIRMED',
        });
      });

      it('rejects inconsistent or incomplete filters', async () => {
        const director = api(await directivo());
        await director
          .get('/api/v1/students')
          .query({ paymentConfirmation: 'CONFIRMED' })
          .expect(400);
        await director
          .get('/api/v1/students')
          .query({ courseId: ids.first.id, academicYearId: ids.year2026.id })
          .expect(400);
        await director
          .get('/api/v1/students')
          .query({ courseId: ids.courseB.id })
          .expect(404);
        await director
          .get('/api/v1/students')
          .query({
            paymentConfirmation: 'MAYBE',
            academicYearId: ids.year2027.id,
          })
          .expect(400);
      });

      it('filters the roster by payment confirmation and pending identification', async () => {
        const director = api(await directivo());
        const roster = (query: object) =>
          director
            .get(`/api/v1/courses/${ids.first.id}/roster`)
            .query(query)
            .expect(200);
        const confirmed = await roster({ paymentConfirmation: 'CONFIRMED' });
        expect(confirmed.body.totalCount).toBe(1);
        expect(confirmed.body.items[0]).toMatchObject({
          paymentConfirmation: 'CONFIRMED',
          student: { id: ids.juan.id },
        });
        const unset = await roster({ paymentConfirmation: 'UNSET' });
        expect(unset.body.totalCount).toBe(2);
        const pending = await roster({ identificationPending: 'true' });
        expect(
          pending.body.items.map(
            (item: { student: { id: string } }) => item.student.id,
          ),
        ).toEqual([ids.luz.id]);
        const all = await roster({});
        // Inés is inactive, so the roster lists the five active students.
        expect(all.body.totalCount).toBe(5);
        await roster({ limit: 100 });
        await director
          .get(`/api/v1/courses/${ids.first.id}/roster`)
          .query({ limit: 101 })
          .expect(400);
      });

      it('narrows the effective subjects of a student to one year', async () => {
        const director = api(await directivo());
        const all = await director
          .get(`/api/v1/students/${ids.juan.id}/effective-course-subjects`)
          .expect(200);
        // Juan has an active 2027 enrollment and a direct subject enrollment.
        expect(all.body.length).toBeGreaterThan(0);
        const inYear = await director
          .get(`/api/v1/students/${ids.juan.id}/effective-course-subjects`)
          .query({ academicYearId: ids.year2027.id })
          .expect(200);
        expect(inYear.body).toEqual(all.body);
        const otherYear = await director
          .get(`/api/v1/students/${ids.juan.id}/effective-course-subjects`)
          .query({ academicYearId: ids.year2026.id })
          .expect(200);
        expect(otherYear.body).toEqual([]);
      });
    });

    describe('new read models', () => {
      it('summarizes a year with SQL aggregates', async () => {
        const director = api(await directivo());
        const overview = await director
          .get(`/api/v1/academic-years/${ids.year2027.id}/overview`)
          .expect(200);
        // Active students enrolled: Juan, María, Ana, Pedro, Luz, Sofía, Aldo.
        expect(overview.body).toEqual({
          academicYearId: ids.year2027.id,
          courses: { draft: 0, active: 2, archived: 1 },
          activeEnrollments: 7,
          sourceManagedActiveEnrollments: 0,
          paymentConfirmation: {
            confirmed: 2,
            pendingPayment: 1,
            paymentReview: 1,
            unset: 3,
          },
          activeTeachers: 1,
          identificationPendingStudents: 1,
          // Inés (inactive student) and Aldo (archived course).
          inconsistentEnrollments: 2,
        });
        const { paymentConfirmation, activeEnrollments } = overview.body;
        expect(
          Object.values(paymentConfirmation as Record<string, number>).reduce(
            (sum, value) => sum + value,
            0,
          ),
        ).toBe(activeEnrollments);
      });

      it('summarizes enrollment by course and pages deterministically', async () => {
        const director = api(await directivo());
        const path = `/api/v1/academic-years/${ids.year2027.id}/enrollment-summary`;
        const full = await director.get(path).expect(200);
        expect(full.body.totalCount).toBe(3);
        expect(full.body.nextCursor).toBeNull();
        expect(full.body.items).toEqual([
          {
            courseId: ids.first.id,
            courseLabel: '1° Básico A',
            courseStatus: 'ACTIVE',
            activeEnrollments: 5,
            confirmed: 1,
            pendingPayment: 1,
            paymentReview: 1,
            unsetPaymentConfirmation: 2,
            identificationPending: 1,
            inconsistentEnrollments: 1,
          },
          {
            courseId: ids.second.id,
            courseLabel: '2° Básico A',
            courseStatus: 'ACTIVE',
            activeEnrollments: 1,
            confirmed: 1,
            pendingPayment: 0,
            paymentReview: 0,
            unsetPaymentConfirmation: 0,
            identificationPending: 0,
            inconsistentEnrollments: 0,
          },
          {
            courseId: ids.archived.id,
            courseLabel: '3° Básico A',
            courseStatus: 'ARCHIVED',
            activeEnrollments: 1,
            confirmed: 0,
            pendingPayment: 0,
            paymentReview: 0,
            unsetPaymentConfirmation: 1,
            identificationPending: 0,
            inconsistentEnrollments: 1,
          },
        ]);

        const seen: string[] = [];
        let cursor: string | null = null;
        for (let page = 0; page < 5; page += 1) {
          const response: request.Response = await director
            .get(path)
            .query({ limit: 2, ...(cursor ? { cursor } : {}) })
            .expect(200);
          seen.push(
            ...response.body.items.map(
              (item: { courseId: string }) => item.courseId,
            ),
          );
          cursor = response.body.nextCursor;
          if (!cursor) break;
        }
        expect(seen).toEqual(
          full.body.items.map((item: { courseId: string }) => item.courseId),
        );
        await director.get(path).query({ limit: 101 }).expect(400);
        await director.get(path).query({ cursor: ids.courseB.id }).expect(400);
      });

      it('lists the enrollment history of a student, newest year first', async () => {
        const director = api(await directivo());
        const path = `/api/v1/students/${ids.juan.id}/enrollments`;
        const history = await director.get(path).expect(200);
        expect(history.body.totalCount).toBe(2);
        expect(history.body.items).toEqual([
          expect.objectContaining({
            studentId: ids.juan.id,
            status: 'ACTIVE',
            paymentConfirmation: 'CONFIRMED',
            academicYear: {
              id: ids.year2027.id,
              label: '2027',
              startDate: '2027-03-01',
              endDate: '2027-12-20',
              status: 'ACTIVE',
            },
            course: {
              id: ids.first.id,
              label: '1° Básico A',
              status: 'ACTIVE',
            },
          }),
          expect.objectContaining({
            status: 'INACTIVE',
            paymentConfirmation: null,
            academicYear: expect.objectContaining({
              label: '2026',
              status: 'CLOSED',
            }),
          }),
        ]);

        const first = await director.get(path).query({ limit: 1 }).expect(200);
        expect(first.body.items).toHaveLength(1);
        expect(first.body.nextCursor).toBe(first.body.items[0].id);
        const second = await director
          .get(path)
          .query({ limit: 1, cursor: first.body.nextCursor })
          .expect(200);
        expect(second.body.items[0].academicYear.label).toBe('2026');
        expect(second.body.nextCursor).toBeNull();

        const filtered = await director
          .get(path)
          .query({ academicYearId: ids.year2026.id, status: 'INACTIVE' })
          .expect(200);
        expect(filtered.body.items).toHaveLength(1);
        await director.get(path).query({ limit: 51 }).expect(400);
        await director.get(path).query({ limit: 50 }).expect(200);
        await director.get(path).query({ status: 'GONE' }).expect(400);
      });

      it('lists the course subjects of a teacher with their student count', async () => {
        const director = api(await directivo());
        const path = `/api/v1/teachers/${ids.carla.id}/course-subjects`;
        const page = await director.get(path).expect(200);
        expect(page.body.totalCount).toBe(3);
        expect(
          page.body.items.map(
            (item: { course: { label: string }; subject: { name: string } }) =>
              `${item.course.label} / ${item.subject.name}`,
          ),
        ).toEqual([
          '1° Básico A / Lenguaje',
          '1° Básico A / Matemática',
          '2° Básico A / Lenguaje',
        ]);
        const counts = Object.fromEntries(
          page.body.items.map(
            (item: {
              subject: { name: string };
              course: { label: string };
              activeStudentCount: number;
            }) => [
              `${item.course.label} / ${item.subject.name}`,
              item.activeStudentCount,
            ],
          ),
        );
        // 1° Básico A has five active students; Matemática adds Sofía directly
        // and Juan is already inherited, so he counts once.
        expect(counts).toEqual({
          '1° Básico A / Lenguaje': 5,
          '1° Básico A / Matemática': 6,
          '2° Básico A / Lenguaje': 1,
        });
        expect(page.body.items[0]).toMatchObject({
          assignmentStatus: 'ACTIVE',
          courseSubjectStatus: 'ACTIVE',
          academicYear: {
            id: ids.year2027.id,
            label: '2027',
            status: 'ACTIVE',
          },
        });

        const seen: string[] = [];
        let cursor: string | null = null;
        for (let index = 0; index < 5; index += 1) {
          const response: request.Response = await director
            .get(path)
            .query({ limit: 1, ...(cursor ? { cursor } : {}) })
            .expect(200);
          seen.push(response.body.items[0].assignmentId);
          cursor = response.body.nextCursor;
          if (!cursor) break;
        }
        expect(seen).toEqual(
          page.body.items.map(
            (item: { assignmentId: string }) => item.assignmentId,
          ),
        );
        expect(new Set(seen).size).toBe(3);

        const inactive = await director
          .get(path)
          .query({ assignmentStatus: 'INACTIVE' })
          .expect(200);
        expect(inactive.body.items).toEqual([]);
        const otherYear = await director
          .get(path)
          .query({ academicYearId: ids.year2026.id })
          .expect(200);
        expect(otherYear.body.items).toEqual([]);
        await director.get(path).query({ limit: 101 }).expect(400);
        await director.get(path).query({ limit: 100 }).expect(200);
        await director
          .get(path)
          .query({ cursor: ids.mathFirst.id })
          .expect(400);
      });

      it('does not issue more queries when a page is larger', async () => {
        const director = api(await directivo());
        const spies = {
          rawQueries: vi.spyOn(prisma, '$queryRaw'),
          groupBy: vi.spyOn(prisma.courseEnrollment, 'groupBy'),
          assignments: vi.spyOn(prisma.courseSubjectTeacher, 'findMany'),
          courses: vi.spyOn(prisma.course, 'findMany'),
        };
        const measure = () =>
          Object.fromEntries(
            Object.entries(spies).map(([name, spy]) => [
              name,
              spy.mock.calls.length,
            ]),
          );
        const teacherPath = `/api/v1/teachers/${ids.carla.id}/course-subjects`;
        const summaryPath = `/api/v1/academic-years/${ids.year2027.id}/enrollment-summary`;

        await director.get(teacherPath).query({ limit: 1 }).expect(200);
        await director.get(summaryPath).query({ limit: 1 }).expect(200);
        const small = measure();
        Object.values(spies).forEach((spy) => spy.mockClear());

        await director.get(teacherPath).query({ limit: 100 }).expect(200);
        await director.get(summaryPath).query({ limit: 100 }).expect(200);
        const large = measure();

        expect(large).toEqual(small);
        // One aggregate for every course subject, three grouped counts for
        // every course, one list query each: nothing is issued per row.
        expect(large).toEqual({
          rawQueries: 1,
          groupBy: 3,
          assignments: 1,
          courses: 1,
        });
      });
    });

    async function snapshot() {
      return {
        years: await prisma.academicYear.count(),
        courses: await prisma.course.count(),
        students: await prisma.student.count(),
        studentNames: await prisma.student.findMany({
          orderBy: { id: 'asc' },
          select: { firstName: true, status: true, nationalId: true },
        }),
        teachers: await prisma.teacher.count(),
        subjects: await prisma.subject.count(),
        courseSubjects: await prisma.courseSubject.count(),
        enrollments: await prisma.courseEnrollment.count(),
        subjectEnrollments: await prisma.studentSubjectEnrollment.count(),
        assignments: await prisma.courseSubjectTeacher.count(),
        drafts: await prisma.courseRolloverDraft.count(),
        commands: await prisma.commandReceipt.count(),
      };
    }
  },
);
