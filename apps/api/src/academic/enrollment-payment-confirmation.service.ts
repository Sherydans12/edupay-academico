import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';

import type { Environment } from '../config/environment';
import { FinancialProjectionConfigService } from '../financial-projection/financial-projection-config.service';
import { financiallyProjectableStudent } from '../financial-projection/financial-projection-outbox.service';
import { PrismaService } from '../persistence/prisma.service';

const settlementSchema = z.object({
  observedAt: z.iso.datetime(),
  items: z
    .array(
      z.object({
        enrollmentId: z.uuid(),
        state: z.enum(['PAID', 'DUE', 'UNKNOWN']),
      }),
    )
    .max(100),
});

@Injectable()
export class EnrollmentPaymentConfirmationService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(
    EnrollmentPaymentConfirmationService.name,
  );
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly config: ConfigService<Environment, true>,
    private readonly projection: FinancialProjectionConfigService,
    private readonly prisma: PrismaService,
  ) {}

  private scopes() {
    return this.config.getOrThrow('ACADEMIC_ENROLLMENT_PAYMENT_SCOPES');
  }

  initial(tenantId: string, academicYearId: string) {
    return this.scopes().includes(`${tenantId}/${academicYearId}`)
      ? ('PENDING_PAYMENT' as const)
      : null;
  }

  onModuleInit() {
    if (!this.scopes().length) return;
    this.timer = setInterval(() => void this.reconcile(), 30_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async reconcile() {
    if (this.running) return;
    this.running = true;
    try {
      for (const scope of this.scopes()) {
        const [tenantId, academicYearId] = scope.split('/');
        try {
          await this.reconcileYear(tenantId!, academicYearId!);
        } catch {
          this.logger.warn(
            'Enrollment payment confirmation could not be reconciled.',
          );
        }
      }
    } finally {
      this.running = false;
    }
  }

  private async reconcileYear(tenantId: string, academicYearId: string) {
    const settings = this.projection.publisherConfiguration(tenantId);
    let after: string | undefined;
    for (;;) {
      const enrollments = await this.prisma.courseEnrollment.findMany({
        where: {
          tenantId,
          status: 'ACTIVE',
          course: { academicYearId },
          student: financiallyProjectableStudent,
          paymentConfirmation: { not: null },
          ...(after ? { id: { gt: after } } : {}),
        },
        select: { id: true, paymentConfirmation: true, updatedAt: true },
        orderBy: { id: 'asc' },
        take: 100,
      });
      if (!enrollments.length) return;
      const response = await fetch(
        `${settings.baseUrl}/api/integrations/academic-financial-projection/enrollment-payment-status`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${settings.token}`,
            'Content-Type': 'application/json',
            'X-EduPay-Service': 'ACADEMIC_PRODUCER',
            'X-EduPay-Service-Key-Id': settings.keyId,
          },
          body: JSON.stringify({
            enrollmentIds: enrollments.map(({ id }) => id),
          }),
          signal: AbortSignal.timeout(settings.timeoutMs),
        },
      );
      if (!response.ok)
        throw new Error('BL enrollment payment request failed.');
      const {
        data: { items, observedAt: timestamp },
      } = z.object({ data: settlementSchema }).parse(await response.json());
      const observedAt = new Date(timestamp);
      const states = new Map(
        items.map(({ enrollmentId, state }) => [enrollmentId, state]),
      );
      if (states.size !== items.length)
        throw new Error('Duplicate BL settlement entry.');
      await this.prisma.$transaction(
        enrollments.flatMap(({ id, paymentConfirmation, updatedAt }) => {
          const state = states.get(id);
          if (!state || state === 'UNKNOWN' || !paymentConfirmation) return [];
          const next =
            state === 'PAID'
              ? 'CONFIRMED'
              : paymentConfirmation === 'CONFIRMED'
                ? 'PAYMENT_REVIEW'
                : paymentConfirmation;
          return [
            this.prisma.courseEnrollment.updateMany({
              where: {
                tenantId,
                id,
                status: 'ACTIVE',
                paymentConfirmation,
                updatedAt,
                OR: [
                  { paymentObservedAt: null },
                  { paymentObservedAt: { lt: observedAt } },
                ],
              },
              data: {
                paymentConfirmation: next,
                paymentObservedAt: observedAt,
                updatedAt,
              },
            }),
          ];
        }),
      );
      after = enrollments.at(-1)!.id;
      if (enrollments.length < 100) return;
    }
  }
}
