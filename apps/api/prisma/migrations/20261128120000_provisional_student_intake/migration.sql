ALTER TABLE "students" ADD COLUMN "provisional_intake_key" VARCHAR(64);

CREATE UNIQUE INDEX "students_tenant_id_provisional_intake_key_key"
ON "students"("tenant_id", "provisional_intake_key");
