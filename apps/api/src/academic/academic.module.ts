import { Module } from '@nestjs/common';

import { SecurityFoundationModule } from '../security/security-foundation.module';
import { FinancialProjectionContractModule } from '../financial-projection/financial-projection-contract.module';
import { CommandIdempotencyService } from '../idempotency/command-idempotency.service';
import {
  ACADEMIC_AUDIT_PORT,
  CorrelatedAcademicAuditLogger,
} from './academic-audit.port';
import {
  AcademicAdminController,
  AcademicContextController,
} from './academic.controller';
import { AcademicService } from './academic.service';
import { EnrollmentPaymentConfirmationService } from './enrollment-payment-confirmation.service';

@Module({
  imports: [SecurityFoundationModule, FinancialProjectionContractModule],
  controllers: [AcademicAdminController, AcademicContextController],
  providers: [
    AcademicService,
    EnrollmentPaymentConfirmationService,
    CommandIdempotencyService,
    CorrelatedAcademicAuditLogger,
    {
      provide: ACADEMIC_AUDIT_PORT,
      useExisting: CorrelatedAcademicAuditLogger,
    },
  ],
  exports: [AcademicService, ACADEMIC_AUDIT_PORT],
})
export class AcademicModule {}
