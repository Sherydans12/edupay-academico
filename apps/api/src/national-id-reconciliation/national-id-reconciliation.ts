import { canonicalStudentNationalId } from '@edupay/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import {
  ACADEMIC_AUDIT_PORT,
  type AcademicAuditPort,
} from '../academic/academic-audit.port';
import { FinancialProjectionConfigService } from '../financial-projection/financial-projection-config.service';
import { FinancialProjectionOutboxService } from '../financial-projection/financial-projection-outbox.service';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../persistence/prisma.service';

/**
 * ADR-0024 point 5.2 / ADR-0027: one-time load of the RUN that Pagos (BL-002)
 * holds for the students it linked to Académico. Input rows come from BL as
 * `academicStudentId<TAB>legacyIntegrationId<TAB>rut`. RUN values are personal
 * data: they are never printed, logged or audited.
 */

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const NATIONAL_ID_RECONCILIATION_USAGE =
  'Usage: node dist/national-id-reconciliation/national-id-reconciliation-main.js ' +
  '--tenant-id <canonical-uuid> [--apply --expect-updates <n>] < rows.tsv';

export class ReconciliationUsageError extends Error {}

export class ReconciliationConflictError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface ReconciliationArguments {
  readonly tenantId: string;
  readonly apply: boolean;
  readonly expectedUpdates: number | null;
}

export function parseReconciliationArguments(
  args: readonly string[],
): ReconciliationArguments {
  let tenantId: string | undefined;
  let apply = false;
  let expectedUpdates: number | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const option = args[index];
    if (option === '--apply' && !apply) {
      apply = true;
      continue;
    }
    const value = args[index + 1];
    index += 1;
    if (!option || !value) {
      throw new ReconciliationUsageError(NATIONAL_ID_RECONCILIATION_USAGE);
    }
    if (option === '--tenant-id' && !tenantId) {
      tenantId = value.toLowerCase();
    } else if (
      option === '--expect-updates' &&
      expectedUpdates === undefined &&
      /^\d+$/.test(value)
    ) {
      expectedUpdates = Number(value);
    } else {
      throw new ReconciliationUsageError(NATIONAL_ID_RECONCILIATION_USAGE);
    }
  }
  if (!tenantId || !UUID_PATTERN.test(tenantId)) {
    throw new ReconciliationUsageError(NATIONAL_ID_RECONCILIATION_USAGE);
  }
  if (apply !== (expectedUpdates !== undefined)) {
    throw new ReconciliationUsageError(
      '--apply requires --expect-updates with the READY count of the dry run, and only then.',
    );
  }
  return { tenantId, apply, expectedUpdates: expectedUpdates ?? null };
}

export interface ReconciliationRow {
  readonly line: number;
  readonly academicStudentId: string;
  readonly legacyIntegrationId: string | null;
  readonly rawRun: string;
}

/** Tab-separated rows; blank lines are ignored, anything else is malformed. */
export function parseReconciliationInput(text: string): {
  rows: ReconciliationRow[];
  malformedLines: number[];
} {
  const rows: ReconciliationRow[] = [];
  const malformedLines: number[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    if (raw.trim() === '') return;
    const parts = raw.split('\t');
    const [studentId, legacy, run] = parts.map((part) => part.trim());
    if (
      parts.length !== 3 ||
      !studentId ||
      !UUID_PATTERN.test(studentId) ||
      !run
    ) {
      malformedLines.push(index + 1);
      return;
    }
    rows.push({
      line: index + 1,
      academicStudentId: studentId.toLowerCase(),
      legacyIntegrationId: legacy ? legacy : null,
      rawRun: run,
    });
  });
  return { rows, malformedLines };
}

export const RECONCILIATION_OUTCOMES = [
  'READY',
  'ALREADY_SET',
  'INVALID_RUN',
  'DUPLICATE_IN_INPUT',
  'STUDENT_NOT_FOUND',
  'REFERENCE_MISMATCH',
  'CONFLICTING_EXISTING',
  'TAKEN_BY_OTHER',
] as const;
export type ReconciliationOutcome = (typeof RECONCILIATION_OUTCOMES)[number];

interface Classified {
  readonly row: ReconciliationRow;
  readonly outcome: ReconciliationOutcome;
  readonly run: string | null;
}

export interface ReconciliationPlan {
  readonly tenantId: string;
  readonly rows: number;
  readonly malformedLines: readonly number[];
  readonly outcomes: Readonly<Record<ReconciliationOutcome, number>>;
  /** Student ids only; never the RUN. */
  readonly conflicts: ReadonlyArray<{
    readonly academicStudentId: string;
    readonly outcome: ReconciliationOutcome;
  }>;
}

export interface ReconciliationResult extends ReconciliationPlan {
  readonly applied: boolean;
  readonly updated: number;
  readonly reprojectedEnrollments: number;
  readonly correlationId: string | null;
}

type Client = PrismaService | Prisma.TransactionClient;

@Injectable()
export class NationalIdReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectionConfig: FinancialProjectionConfigService,
    private readonly outbox: FinancialProjectionOutboxService,
    @Inject(ACADEMIC_AUDIT_PORT) private readonly audit: AcademicAuditPort,
  ) {}

  async plan(
    tenantId: string,
    input: ReturnType<typeof parseReconciliationInput>,
  ): Promise<ReconciliationPlan> {
    await this.requireTenant(this.prisma, tenantId);
    const classified = await this.classify(this.prisma, tenantId, input.rows);
    return this.summary(tenantId, input, classified);
  }

  async apply(
    tenantId: string,
    input: ReturnType<typeof parseReconciliationInput>,
    expectedUpdates: number,
  ): Promise<ReconciliationResult> {
    if (input.malformedLines.length > 0) {
      throw new ReconciliationConflictError(
        'MALFORMED_INPUT',
        `The input has ${input.malformedLines.length} malformed line(s); fix the extraction first.`,
      );
    }
    const correlationId = randomUUID();
    const reproject = this.projectionConfig.enabled();
    const result = await this.prisma.$transaction(
      async (tx) => {
        await this.requireTenant(tx, tenantId);
        const classified = await this.classify(tx, tenantId, input.rows);
        const ready = classified.filter((item) => item.outcome === 'READY');
        if (ready.length !== expectedUpdates) {
          throw new ReconciliationConflictError(
            'RECONCILIATION_COUNTS_CHANGED',
            `Expected ${expectedUpdates} READY rows but found ${ready.length}. Run the dry run again.`,
          );
        }
        for (const item of ready) {
          await tx.student.update({
            where: {
              tenantId_id: { tenantId, id: item.row.academicStudentId },
            },
            data: { nationalIdType: 'RUN', nationalId: item.run },
          });
        }
        const reprojected =
          reproject && ready.length > 0
            ? await this.outbox.reprojectEnrollments(
                tx,
                {
                  tenantId,
                  status: 'ACTIVE',
                  studentId: {
                    in: ready.map((item) => item.row.academicStudentId),
                  },
                },
                `national-id-reconciliation:${correlationId}`,
              )
            : 0;
        return { classified, updated: ready.length, reprojected };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 120_000,
      },
    );
    await this.audit.recordSystem?.({
      action: 'STUDENT_NATIONAL_IDS_RECONCILED',
      actorType: 'SYSTEM_INTEGRATION',
      correlationId,
      resourceId: tenantId,
      resourceType: 'Tenant',
      source: 'EDUPAY',
      summary: {
        updated: result.updated,
        reprojectedEnrollments: result.reprojected,
      },
      tenantId,
    });
    return {
      ...this.summary(tenantId, input, result.classified),
      applied: true,
      updated: result.updated,
      reprojectedEnrollments: result.reprojected,
      correlationId,
    };
  }

  private async classify(
    client: Client,
    tenantId: string,
    rows: readonly ReconciliationRow[],
  ): Promise<Classified[]> {
    const runs = rows.map((row) =>
      canonicalStudentNationalId('RUN', row.rawRun),
    );
    // A RUN or a student repeated in the input is ambiguous: none applies.
    const byRun = new Map<string, Set<string>>();
    const byStudent = new Map<string, number>();
    rows.forEach((row, index) => {
      byStudent.set(
        row.academicStudentId,
        (byStudent.get(row.academicStudentId) ?? 0) + 1,
      );
      const run = runs[index];
      if (!run) return;
      byRun.set(
        run,
        (byRun.get(run) ?? new Set<string>()).add(row.academicStudentId),
      );
    });
    const ids = [...new Set(rows.map((row) => row.academicStudentId))];
    const students = await client.student.findMany({
      where: { tenantId, id: { in: ids } },
      select: {
        id: true,
        externalReference: true,
        nationalIdType: true,
        nationalId: true,
      },
    });
    const studentById = new Map(
      students.map((student) => [student.id, student]),
    );
    const validRuns = [...byRun.keys()];
    const holders = await client.student.findMany({
      where: { tenantId, nationalIdType: 'RUN', nationalId: { in: validRuns } },
      select: { id: true, nationalId: true },
    });
    const holderByRun = new Map(
      holders.map((holder) => [holder.nationalId as string, holder.id]),
    );

    return rows.map((row, index) => {
      const run = runs[index] ?? null;
      const outcome = ((): ReconciliationOutcome => {
        if (!run) return 'INVALID_RUN';
        if (
          (byRun.get(run)?.size ?? 0) > 1 ||
          (byStudent.get(row.academicStudentId) ?? 0) > 1
        ) {
          return 'DUPLICATE_IN_INPUT';
        }
        const student = studentById.get(row.academicStudentId);
        if (!student) return 'STUDENT_NOT_FOUND';
        if (
          student.externalReference &&
          row.legacyIntegrationId &&
          student.externalReference !== row.legacyIntegrationId
        ) {
          return 'REFERENCE_MISMATCH';
        }
        if (student.nationalId) {
          return student.nationalIdType === 'RUN' && student.nationalId === run
            ? 'ALREADY_SET'
            : 'CONFLICTING_EXISTING';
        }
        const holder = holderByRun.get(run);
        if (holder && holder !== student.id) return 'TAKEN_BY_OTHER';
        return 'READY';
      })();
      return { row, outcome, run };
    });
  }

  private summary(
    tenantId: string,
    input: ReturnType<typeof parseReconciliationInput>,
    classified: readonly Classified[],
  ): ReconciliationPlan {
    const outcomes = Object.fromEntries(
      RECONCILIATION_OUTCOMES.map((outcome) => [outcome, 0]),
    ) as Record<ReconciliationOutcome, number>;
    for (const item of classified) outcomes[item.outcome] += 1;
    return {
      tenantId,
      rows: input.rows.length,
      malformedLines: input.malformedLines,
      outcomes,
      conflicts: classified
        .filter(
          (item) => item.outcome !== 'READY' && item.outcome !== 'ALREADY_SET',
        )
        .map((item) => ({
          academicStudentId: item.row.academicStudentId,
          outcome: item.outcome,
        })),
    };
  }

  private async requireTenant(client: Client, tenantId: string) {
    const tenant = await client.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true },
    });
    if (!tenant) {
      throw new ReconciliationConflictError(
        'TENANT_NOT_FOUND',
        'The canonical Académico tenant does not exist.',
      );
    }
  }
}
