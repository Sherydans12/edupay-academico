import { randomUUID } from 'node:crypto';
import { runCheckDigit } from '@edupay/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { AcademicAuditPort } from '../src/academic/academic-audit.port';
import type { FinancialProjectionConfigService } from '../src/financial-projection/financial-projection-config.service';
import { FinancialProjectionOutboxService } from '../src/financial-projection/financial-projection-outbox.service';
import {
  NationalIdReconciliationService,
  parseReconciliationInput,
} from '../src/national-id-reconciliation/national-id-reconciliation';
import { PrismaService } from '../src/persistence/prisma.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const TENANT_A = randomUUID();
const TENANT_B = randomUUID();

/** Synthetic RUN with a valid check digit, formatted like Pagos stores it. */
function run(body: string): { raw: string; canonical: string } {
  const dv = runCheckDigit(body);
  const dotted = body.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return { raw: `${dotted}-${dv}`, canonical: `${body}${dv}` };
}

describe
  .runIf(testDatabaseUrl)
  .sequential('RUN reconciliation from Pagos (PostgreSQL e2e)', () => {
    let prisma: PrismaService;
    let service: NationalIdReconciliationService;
    const recordSystem = vi.fn(() => Promise.resolve());
    const ids: Record<string, string> = {};
    const id = (key: string): string => {
      const value = ids[key];
      if (!value) throw new Error(`Missing synthetic student ${key}`);
      return value;
    };
    const runs = {
      ready: run('15000001'),
      already: run('15000002'),
      existing: run('15000003'),
      other: run('15000004'),
      duplicate: run('15000005'),
      held: run('15000006'),
      crossTenant: run('15000007'),
      mismatch: run('15000008'),
      replacement: run('15000009'),
      unknown: run('15000010'),
    };

    beforeAll(async () => {
      vi.stubEnv('DATABASE_URL', testDatabaseUrl as string);
      prisma = new PrismaService();
      service = new NationalIdReconciliationService(
        prisma,
        { enabled: () => true } as unknown as FinancialProjectionConfigService,
        new FinancialProjectionOutboxService(),
        { record: () => Promise.resolve(), recordSystem } as AcademicAuditPort,
      );
      await prisma.tenant.createMany({
        data: [{ id: TENANT_A }, { id: TENANT_B }],
      });
      const year = await prisma.academicYear.create({
        data: {
          tenantId: TENANT_A,
          label: '2026',
          startDate: new Date('2026-03-01T00:00:00.000Z'),
          endDate: new Date('2026-12-15T00:00:00.000Z'),
          status: 'ACTIVE',
        },
      });
      const course = await prisma.course.create({
        data: {
          tenantId: TENANT_A,
          academicYearId: year.id,
          label: '2° Medio A',
          status: 'ACTIVE',
          source: 'MANUAL',
          externalReference: 'course-ref',
        },
      });
      const student = async (
        key: string,
        data: {
          tenantId?: string;
          externalReference?: string;
          nationalId?: string;
        } = {},
      ) => {
        const record = await prisma.student.create({
          data: {
            tenantId: data.tenantId ?? TENANT_A,
            firstName: 'Alumno',
            lastName: `Sintético ${key}`,
            source: 'MANUAL',
            externalReference: data.externalReference ?? `ref-${key}`,
            ...(data.nationalId
              ? { nationalIdType: 'RUN', nationalId: data.nationalId }
              : {}),
          },
        });
        ids[key] = record.id;
        return record;
      };
      const ready = await student('ready');
      await prisma.courseEnrollment.create({
        data: {
          tenantId: TENANT_A,
          studentId: ready.id,
          courseId: course.id,
          source: 'MANUAL',
          externalReference: 'enrollment-ref',
        },
      });
      await student('mismatch');
      await student('already', { nationalId: runs.already.canonical });
      await student('existing', { nationalId: runs.existing.canonical });
      await student('dupA');
      await student('dupB');
      await student('holder', { nationalId: runs.held.canonical });
      await student('taken');
      await student('invalid');
      await student('otherTenant', { tenantId: TENANT_B });
    });

    afterAll(async () => {
      for (const tenantId of [TENANT_A, TENANT_B]) {
        await prisma.financialProjectionOutboxEvent.deleteMany({
          where: { tenantId },
        });
        await prisma.courseEnrollment.deleteMany({ where: { tenantId } });
        await prisma.student.deleteMany({ where: { tenantId } });
        await prisma.course.deleteMany({ where: { tenantId } });
        await prisma.academicYear.deleteMany({ where: { tenantId } });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      }
      await prisma.$disconnect();
      vi.unstubAllEnvs();
    });

    function rows(extra: string[] = []) {
      return parseReconciliationInput(
        [
          `${id('ready')}\tref-ready\t${runs.ready.raw}`,
          `${id('mismatch')}\tref-somebody-else\t${runs.mismatch.raw}`,
          `${id('already')}\tref-already\t${runs.already.raw}`,
          `${id('existing')}\tref-existing\t${runs.replacement.raw}`,
          `${id('dupA')}\tref-dupA\t${runs.duplicate.raw}`,
          `${id('dupB')}\tref-dupB\t${runs.duplicate.raw}`,
          `${id('taken')}\tref-taken\t${runs.held.raw}`,
          `${id('invalid')}\tref-invalid\t12.345.678-0`,
          `${randomUUID()}\t\t${runs.unknown.raw}`,
          `${id('otherTenant')}\tref-otherTenant\t${runs.crossTenant.raw}`,
          ...extra,
        ].join('\n'),
      );
    }

    it('classifies every row without exposing a RUN', async () => {
      const plan = await service.plan(TENANT_A, rows(['broken line']));
      expect(plan.outcomes).toEqual({
        READY: 1,
        ALREADY_SET: 1,
        INVALID_RUN: 1,
        DUPLICATE_IN_INPUT: 2,
        STUDENT_NOT_FOUND: 2,
        REFERENCE_MISMATCH: 1,
        CONFLICTING_EXISTING: 1,
        TAKEN_BY_OTHER: 1,
      });
      expect(plan.malformedLines).toEqual([11]);
      expect(plan.conflicts).toHaveLength(8);
      const printed = JSON.stringify(plan);
      for (const value of Object.values(runs)) {
        expect(printed).not.toContain(value.canonical);
        expect(printed).not.toContain(value.raw);
      }
      expect(
        await prisma.student.findUniqueOrThrow({
          where: { tenantId_id: { tenantId: TENANT_A, id: id('ready') } },
        }),
      ).toMatchObject({ nationalId: null });
    });

    it('refuses malformed input and changed counts, then applies once', async () => {
      await expect(
        service.apply(TENANT_A, rows(['broken line']), 1),
      ).rejects.toMatchObject({ code: 'MALFORMED_INPUT' });
      await expect(service.apply(TENANT_A, rows(), 2)).rejects.toMatchObject({
        code: 'RECONCILIATION_COUNTS_CHANGED',
      });

      const applied = await service.apply(TENANT_A, rows(), 1);
      expect(applied).toMatchObject({
        applied: true,
        updated: 1,
        reprojectedEnrollments: 1,
      });
      expect(
        await prisma.student.findUniqueOrThrow({
          where: { tenantId_id: { tenantId: TENANT_A, id: id('ready') } },
        }),
      ).toMatchObject({
        nationalIdType: 'RUN',
        nationalId: runs.ready.canonical,
      });
      const events = await prisma.financialProjectionOutboxEvent.findMany({
        where: { tenantId: TENANT_A },
      });
      expect(events).toHaveLength(1);
      expect(JSON.stringify(events[0]?.payload)).toContain(
        runs.ready.canonical,
      );
      expect(recordSystem).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'STUDENT_NATIONAL_IDS_RECONCILED',
          summary: { updated: 1, reprojectedEnrollments: 1 },
        }),
      );
      expect(JSON.stringify(recordSystem.mock.calls)).not.toContain(
        runs.ready.canonical,
      );

      for (const key of ['existing', 'holder', 'otherTenant']) {
        const record = await prisma.student.findFirstOrThrow({
          where: { id: id(key) },
        });
        expect(record.nationalId).toBe(
          key === 'existing'
            ? runs.existing.canonical
            : key === 'holder'
              ? runs.held.canonical
              : null,
        );
      }

      const again = await service.apply(TENANT_A, rows(), 0);
      expect(again.updated).toBe(0);
      expect(again.outcomes.ALREADY_SET).toBe(2);
    });
  });
