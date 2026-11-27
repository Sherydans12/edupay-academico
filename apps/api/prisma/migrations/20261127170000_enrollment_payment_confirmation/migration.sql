CREATE TYPE "EnrollmentPaymentConfirmation" AS ENUM ('PENDING_PAYMENT', 'CONFIRMED', 'PAYMENT_REVIEW');

ALTER TABLE "course_enrollments"
  ADD COLUMN "payment_confirmation" "EnrollmentPaymentConfirmation",
  ADD COLUMN "payment_observed_at" TIMESTAMPTZ(3);

CREATE INDEX "course_enrollments_tenant_id_payment_confirmation_id_idx"
  ON "course_enrollments" ("tenant_id", "payment_confirmation", "id");
