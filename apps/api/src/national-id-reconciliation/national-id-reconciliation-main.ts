import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';

import {
  ACADEMIC_AUDIT_PORT,
  CorrelatedAcademicAuditLogger,
} from '../academic/academic-audit.port';
import { validateEnvironment } from '../config/environment';
import { FinancialProjectionConfigService } from '../financial-projection/financial-projection-config.service';
import { FinancialProjectionOutboxService } from '../financial-projection/financial-projection-outbox.service';
import { PersistenceModule } from '../persistence/persistence.module';
import {
  NationalIdReconciliationService,
  parseReconciliationArguments,
  parseReconciliationInput,
  ReconciliationConflictError,
  ReconciliationUsageError,
} from './national-id-reconciliation';

@Module({
  imports: [
    ConfigModule.forRoot({
      cache: true,
      isGlobal: true,
      validate: validateEnvironment,
    }),
    PersistenceModule,
  ],
  providers: [
    CorrelatedAcademicAuditLogger,
    {
      provide: ACADEMIC_AUDIT_PORT,
      useExisting: CorrelatedAcademicAuditLogger,
    },
    FinancialProjectionConfigService,
    FinancialProjectionOutboxService,
    NationalIdReconciliationService,
  ],
})
class NationalIdReconciliationAppModule {}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  const args = parseReconciliationArguments(process.argv.slice(2));
  const input = parseReconciliationInput(await readStdin());
  const application = await NestFactory.createApplicationContext(
    NationalIdReconciliationAppModule,
    { logger: ['error', 'warn', 'log'] },
  );
  try {
    const service = application.get(NationalIdReconciliationService);
    if (args.apply && args.expectedUpdates !== null) {
      const result = await service.apply(
        args.tenantId,
        input,
        args.expectedUpdates,
      );
      console.log(
        JSON.stringify({
          action: 'STUDENT_NATIONAL_ID_RECONCILIATION',
          ...result,
        }),
      );
      return;
    }
    const plan = await service.plan(args.tenantId, input);
    console.log(
      JSON.stringify({
        action: 'STUDENT_NATIONAL_ID_RECONCILIATION_DRY_RUN',
        applied: false,
        ...plan,
      }),
    );
  } finally {
    await application.close();
  }
}

void main().catch((error: unknown) => {
  if (
    error instanceof ReconciliationUsageError ||
    error instanceof ReconciliationConflictError
  ) {
    console.error(
      JSON.stringify({
        action: 'STUDENT_NATIONAL_ID_RECONCILIATION_REFUSED',
        code:
          error instanceof ReconciliationConflictError ? error.code : 'USAGE',
        message: error.message,
      }),
    );
  } else {
    console.error('STUDENT_NATIONAL_ID_RECONCILIATION_FAILED');
  }
  process.exitCode = 1;
});
