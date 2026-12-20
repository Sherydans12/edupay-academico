# ADR-0030 · Capability `ReadAcademicStructure`, `academicReadScope()` y contratos de lectura para el Panel de Dirección

- **Estado:** Aceptado (2026-12-17)
- **Decisiones relacionadas:** [ADR-0009](ADR-0009-identity-contract-reconciliation.md), [ADR-0021](ADR-0021-ecosystem-domain-ownership-transition.md), [ADR-0023](ADR-0023-die-sensitive-record-boundary.md), [ADR-0024](ADR-0024-academic-admission-and-student-identifier-proposal.md), [ADR-0025](ADR-0025-data-authority-and-annual-cycle.md), [ADR-0028](ADR-0028-enrollment-payment-confirmation.md), [ADR-0029](ADR-0029-provisional-student-intake.md), `EduPayIdentity` ADR-0013, `BL-002` ADR-0031
- **Alcance de este corte:** Solo documentación (ADR y especificación de contratos). El corte de implementación quedó en la rama `codex/panel-direccion-academico` (ver «Nota de implementación» al final); no incluye migraciones ni despliegue.

## Contexto

El 17 de diciembre de 2026 se aprobaron el diseño y las decisiones definitivas del **Panel de Dirección** (`edupay-direccion`), una aplicación web nueva e independiente (Next.js con BFF del lado servidor), de solo lectura, para director y sostenedor, autenticada con EduPay Identity y sin base de dominio propia, publicada en `https://direccion.edupay.baselogic.cl` (con DNS y Coolify configurados en un corte de publicación posterior, con autorización aparte). El navegador solo habla con el BFF y con Identity.

En la base verificada (`8344bdf1e993492d78b43dfde43a4b7bda18d135`), EduPay Académico presenta las siguientes restricciones para soportar el rol `DIRECTIVO` (definido en `EduPayIdentity` ADR-0013):

1. `identityRoles` (`apps/api/src/identity/identity.types.ts:1-8`) no incluye `DIRECTIVO`. El verificador JWT valida `roles: z.array(z.enum(identityRoles)).min(1)` (`apps/api/src/identity/jwks-identity-access-token-verifier.ts:23`), por lo que cualquier token con `DIRECTIVO` sería rechazado con `401` si Académico no se actualiza antes que Identity.
2. En contraste, el claim `aud` **ya** acepta `string | string[]` (`apps/api/src/identity/jwks-identity-access-token-verifier.ts:15`) y `jwtVerify` valida coincidencia contra `IDENTITY_AUDIENCE` (`apps/api/src/identity/jwks-identity-access-token-verifier.ts:78, 105`), lo cual es compatible con el soporte multi-audiencia de Identity (RFC 7519 §4.1.3).
3. Todo `AcademicAdminController` exige `@RequireCapabilities(TenantCapability.AdministerAcademicStructure)` a nivel de clase (`apps/api/src/academic/academic.controller.ts:124`), capability exclusiva de `TENANT_ADMIN` (`apps/api/src/authorization/authorization.types.ts:17`). Además, `AcademicService.adminScope()` (`apps/api/src/academic/academic.service.ts:2691-2698`) revalida esa misma capability internamente en **50** llamadas dentro del servicio (51 ocurrencias en el archivo contando la declaración).
4. En `apps/web/src/auth/`, `IdentityRole` (`current-session.ts:6-7`), `supportedRoles` (`session-provider.tsx:101-112`), `roleWorkspace` (`session-provider.tsx:71-83`) y `destinationForRoles` (`session-provider.tsx:85-91`) no contemplan `DIRECTIVO`, por lo que `trustedSession` (`session-provider.tsx:114-126`) lanzaría `IdentityApiError` `403 FORBIDDEN`. Además, el alta de cuentas en `apps/web/src/components/account-provisioning.tsx:64, 83`, `apps/web/src/auth/session-provider.tsx:52-56` y `apps/web/src/identity/identity-client.ts:7-12, 70` solo admite `STUDENT` y `TEACHER`.
5. Faltan endpoints/filtros de lectura específicos para evitar consultas N+1 y habilitar búsqueda tokenizada en el MVP (sección 5.3 paso 2 del análisis base).

## Decisión

### 1. Aceptación de `DIRECTIVO` y nueva capability `ReadAcademicStructure`

- Agregar `'DIRECTIVO'` a `identityRoles` (`apps/api/src/identity/identity.types.ts:1-8`).
- En `apps/api/src/authorization/authorization.types.ts:3-23`:
  - Agregar `TenantCapability.ReadAcademicStructure = 'academic-structure:read'`.
  - Asignar `capabilityRoles[TenantCapability.ReadAcademicStructure] = ['TENANT_ADMIN', 'DIRECTIVO'] as const`.
  - Agregar `'DIRECTIVO'` a `capabilityRoles[TenantCapability.AccessTenant]` (junto a `'TENANT_ADMIN'`, `'STAFF'`, `'TEACHER'`, `'STUDENT'`).
  - Mantener `AdministerAcademicStructure`, `ManageLearningContent` y `ViewTenantSubmissions` **sin** `DIRECTIVO`.
- `AuthorizationGuard` ya utiliza `this.reflector.getAllAndOverride(..., [context.getHandler(), context.getClass()])` (`apps/api/src/authorization/authorization.guard.ts:19-21`). Por lo tanto, decorar un handler individual con `@RequireCapabilities(TenantCapability.ReadAcademicStructure)` reemplaza de forma segura el decorador de clase `AdministerAcademicStructure` (`apps/api/src/academic/academic.controller.ts:124`), dejando todas las mutaciones protegidas por `AdministerAcademicStructure` por defecto.
- **CORS:** no se agrega el origen del Panel de Dirección (`https://direccion.edupay.baselogic.cl`) a `ACADEMIC_TRUSTED_WEB_ORIGINS` (`apps/api/src/config/environment.ts:293`) mientras todas las llamadas de datos salgan del BFF del lado servidor.

### 2. Nuevo helper `academicReadScope()`

En `apps/api/src/academic/academic.service.ts`, junto a `adminScope()` (L2691-2698) y `readScope()` (L2700-2707, que exige `AccessTenant`), se introducirá `academicReadScope()`:

```ts
private academicReadScope(context: AcademicRequestContext): TenantQueryScope {
  this.authorization.requireCapability(
    context.principal,
    context.tenant,
    TenantCapability.ReadAcademicStructure,
  );
  return TenantQueryScope.fromTrustedContext(context.tenant);
}
```

- **Únicamente** los métodos de lectura correspondientes a los endpoints aprobados en la sección 3 migran de `adminScope()` a `academicReadScope()`.
- Todas las mutaciones (`POST`/`PATCH`/`PUT`/`DELETE`) y los borradores operativos de avance anual permanecen en `adminScope()`.
- `TenantContextGuard` sigue rechazando cualquier selector cross-tenant en headers, params, query o body (`apps/api/src/tenant/tenant-context.guard.ts:71-111`).

### 3. Lista exacta de endpoints existentes que se abren (y los que se excluyen)

Todos los endpoints del `AcademicAdminController` tienen prefijo `/api/v1/` (`apps/api/src/bootstrap/configure-application.ts:16-20`).

#### A. Endpoints `GET` existentes que pasan a `@RequireCapabilities(TenantCapability.ReadAcademicStructure)`

| Endpoint | Ubicación actual (`academic.controller.ts`) | Guard / header adicional | Notas |
| --- | --- | --- | --- |
| `GET /api/v1/tenant` | L131 | — | UUID opaco y timestamps. |
| `GET /api/v1/academic-preparation/status` | L137 | `@RequireCurrentIdentityStatus()` (L138) | Se conserva la revalidación en línea. |
| `GET /api/v1/academic-years` | L154 | — | Paginado por cursor. |
| `GET /api/v1/academic-years/:id` | L162 | — | Detalle de año. |
| `GET /api/v1/academic-years/:id/overview` | L168 | — | Se amplían conteos en SQL (ver sección 5.3). |
| `GET /api/v1/courses` | L205 | — | Se agrega `search` (ver sección 5.4). |
| `GET /api/v1/courses/:id` | L213 | — | Detalle de curso. |
| `GET /api/v1/students` | L238 | — | Sin RUN/IPE; se tokeniza `search` y se agregan filtros (ver secciones 5.4 y 5.5). |
| `GET /api/v1/students/:id` | L247 | — | Sin RUN/IPE. |
| `GET /api/v1/students/:id/effective-course-subjects` | L298 | — | Se agrega filtro opcional `academicYearId`. |
| `GET /api/v1/teachers` | L313 | — | Se tokeniza `search` (ver sección 5.4). |
| `GET /api/v1/teachers/:id` | L321 | — | Detalle de docente. |
| `GET /api/v1/subjects` | L374 | — | Catálogo de asignaturas. |
| `GET /api/v1/subjects/:id` | L383 | — | Detalle de asignatura. |
| `GET /api/v1/course-subjects` | L409 | — | Catálogo curso-asignatura. |
| `GET /api/v1/course-enrollments/inconsistent` | L554 | — | Alertas de integridad de matrícula (sin RUN/email). |
| `GET /api/v1/courses/:id/roster` | L568 | — | Se agregan filtros y búsqueda tokenizada (ver sección 5.5). |
| `GET /api/v1/courses/:id/roster/summary` | L577 | — | Conteo resumido de nómina. |
| `GET /api/v1/course-subjects/:id/teachers` | L615 | — | Docentes asignados a una asignatura de curso. |

*Nota:* `GET /api/v1/tenant/operational-profile` (`apps/api/src/tenant-profile/tenant-operational-profile.controller.ts:21-31`) ya está protegido por `TenantCapability.AccessTenant` (con `Cache-Control: private, no-store`), por lo que `DIRECTIVO` accede automáticamente al incluirse en `AccessTenant`.

#### B. Endpoints con RUN/IPE y auditoría con mecanismo existente

**Mecanismo de auditoría existente confirmado:** Académico audita eventos del módulo académico a través del puerto `ACADEMIC_AUDIT_PORT` (`apps/api/src/academic/academic-audit.port.ts:5, 16-19`), implementado por `CorrelatedAcademicAuditLogger` (`apps/api/src/academic/academic-audit.port.ts:37-54`), registrado en `AcademicModule` (`apps/api/src/academic/academic.module.ts:24-27`) e inyectado en `AcademicService` (`apps/api/src/academic/academic.service.ts:172-173`) mediante el helper `recordAudit()` (`apps/api/src/academic/academic.service.ts:2870-2884`).

**Garantía de que NO se guarda RUN/IPE en el evento:** `CorrelatedAcademicAuditLogger.record()` (`apps/api/src/academic/academic-audit.port.ts:40-54`) registra únicamente `action`, `actorIdentityUserId`, `courseSubjectId`, `membershipId`, `requestId`, `resourceId`, `resourceType`, `summary`, `sessionId` y `tenantId` —sin datos personales ni valores antes/después (política documentada en `academic-audit.port.ts:33-34`: *"It intentionally records no before/after profile data."*). Este es exactamente el mismo patrón ya utilizado en `STUDENT_ADMITTED` (`academic.service.ts:1330-1336`, comentario: `// Audit records ids only; the RUN/IPE and names are never logged.`) y `STUDENT_NATIONAL_ID_COMPLETED` (`academic.service.ts:1487-1492`). Por decisión aprobada el 2026-12-17, **se reutiliza este mecanismo existente** y no se crea una tabla nueva de auditoría en el MVP.

1. **`GET /api/v1/students/:id/details`** (`apps/api/src/academic/academic.controller.ts:253-254`, `apps/api/src/academic/academic.service.ts:743-753`):
   - Devuelve `Student` más `nationalIdType` (`RUN | IPE`) y `nationalId` (`packages/contracts/src/student-admission.ts:64-68`).
   - Hoy tiene `@Header('Cache-Control', 'private, no-store')` (L254), **pero no** tiene `@RequireCurrentIdentityStatus()` **ni** invoca `this.recordAudit(...)`.
   - **Requisitos aprobados para abrirlo a `ReadAcademicStructure`:** (i) añadir `@RequireCurrentIdentityStatus()` en el handler, (ii) invocar `await this.recordAudit(context, 'STUDENT_NATIONAL_ID_REVEALED', 'Student', id)` (`academic.service.ts:2870-2884`) sin incluir el RUN/IPE ni nombres en el evento ni en logs, y (iii) mantener `Cache-Control: private, no-store` (el BFF jamás cachea ni loguea esta respuesta).
2. **`POST /api/v1/student-admissions/lookup`** (`apps/api/src/academic/academic.controller.ts:440-442`):
   - Búsqueda exacta **sin efectos secundarios** que recibe `{ nationalIdType, nationalId }` en el body (evita filtrar RUN/IPE en URLs, proxies e historial) y retorna `{ student: Student | null }` (sin devolver el RUN/IPE).
   - Ya exige `@RequireCurrentIdentityStatus()` (L442). Se abre a `ReadAcademicStructure` para soportar la búsqueda federada del BFF (`POST /api/search`) cuando la consulta coincide con formato RUN/IPE, manteniendo `@Header('Cache-Control', 'private, no-store')` y auditoría vía `this.audit.record(...)` sin el RUN/IPE en el evento ni en logs.

#### C. Endpoints explícitamente excluidos para `DIRECTIVO`

- **Todas las mutaciones** de `AcademicAdminController` (`POST`, `PATCH`, `PUT`, `DELETE`, salvo `POST /api/v1/student-admissions/lookup` sin efectos secundarios): conservan `AdministerAcademicStructure` → `403`.
- **`GET /api/v1/courses/:sourceCourseId/rollover-drafts/:targetAcademicYearId`** (`academic.controller.ts:507`): borrador operativo de avance anual; conserva `AdministerAcademicStructure` → `403`.
- **Todo el módulo DIE (`GET /api/v1/die/*`)** (`apps/api/src/die/die.controller.ts:61-302`): excluido por [ADR-0023](ADR-0023-die-sensitive-record-boundary.md). En `DieAccessService.require()` (`apps/api/src/die/die-access.service.ts:27-59`), solo `TENANT_ADMIN` accede sin asignación explícita y la elegibilidad de miembros DIE solo admite `['STAFF', 'TEACHER', 'TENANT_ADMIN']` (L54). `DIRECTIVO` no se agrega a esa lista; recibe `403`. El Panel de Dirección tampoco debe mostrar conteos ni indicadores de pertenencia a DIE.
- **`AcademicContextController`** (`academic.controller.ts:632-672`): `student-context/profile`, `student-context/course-subjects`, `teacher-context/course-subjects` y `course-subjects/:id/roster` son vistas propias de alumno/docente, no transversales de dirección.

### 4. Exclusión de exportaciones y notas/asistencia en el MVP

- No se agregan endpoints de exportación CSV/XLSX en el MVP.
- Notas/calificaciones y asistencia no existen en `apps/api/prisma/schema.prisma` y quedan fuera de este ADR.

### 5. Endpoints de lectura nuevos y extendidos (sección 5.3, paso 2)

Todos siguen la convención de Académico: JSON directo validado con `@ContractResponse(...)` (Zod `.strict()`), sin wrapper `{ data }`, paginación por cursor opaco (`cursor` UUID = `paginationToken`, `take: limit + 1`, `nextCursor: UUID | null`, `packages/contracts/src/academic.ts:61-66`) y conteos ejecutados en SQL.

#### 5.1 Historial de matrículas por alumno (nuevo)

- **Ruta:** `GET /api/v1/students/:id/enrollments`
- **Capability:** `TenantCapability.ReadAcademicStructure`
- **Query DTO (`studentEnrollmentHistoryQuerySchema`):**
  - `cursor?: UUID` (opcional)
  - `limit?: number` (entero, `1..50`, default `20`)
  - `academicYearId?: UUID` (opcional)
  - `status?: 'ACTIVE' | 'INACTIVE'` (opcional, `relationshipStatusSchema`)
- **Response DTO (`studentEnrollmentHistoryPageSchema`):**
  ```ts
  {
    items: Array<{
      id: UUID;
      studentId: UUID;
      academicYear: { id: UUID; label: string; startDate: string; endDate: string; status: AcademicYearStatus };
      course: { id: UUID; label: string; status: CourseStatus };
      source: string;
      status: RelationshipStatus;
      paymentConfirmation: 'PENDING_PAYMENT' | 'CONFIRMED' | 'PAYMENT_REVIEW' | null;
      createdAt: Timestamp;
      updatedAt: Timestamp;
    }>;
    nextCursor: UUID | null;
    totalCount?: number;
  }
  ```
- **Orden determinista:** `academicYear.startDate DESC`, `createdAt DESC`, `id ASC`.
- **Extensión complementaria en `GET /api/v1/students/:id/effective-course-subjects` (L298):** aceptar query opcional `academicYearId?: UUID` (`studentEffectiveCourseSubjectsQuerySchema`) para acotar asignaturas al año seleccionado en Alumno 360.

#### 5.2 Cursos y asignaturas de un docente (nuevo)

- **Ruta:** `GET /api/v1/teachers/:id/course-subjects`
- **Capability:** `TenantCapability.ReadAcademicStructure`
- **Query DTO (`teacherCourseSubjectsQuerySchema`):**
  - `cursor?: UUID` (opcional)
  - `limit?: number` (entero, `1..100`, default `50`)
  - `academicYearId?: UUID` (opcional)
  - `status?: 'ACTIVE' | 'ARCHIVED'` (opcional, `courseSubjectStatusSchema`)
  - `assignmentStatus?: 'ACTIVE' | 'INACTIVE'` (opcional, default `'ACTIVE'`)
- **Response DTO (`teacherCourseSubjectsPageSchema`):**
  ```ts
  {
    items: Array<{
      assignmentId: UUID;
      assignmentStatus: RelationshipStatus;
      courseSubjectId: UUID;
      courseSubjectStatus: CourseSubjectStatus;
      academicYear: { id: UUID; label: string; status: AcademicYearStatus };
      course: { id: UUID; label: string; status: CourseStatus };
      subject: { id: UUID; name: string };
      activeStudentCount: number; // agregado en SQL (GROUP BY / _count), sin N+1
    }>;
    nextCursor: UUID | null;
    totalCount?: number;
  }
  ```
- **Orden determinista:** `course.label ASC`, `subject.name ASC`, `assignmentId ASC`.

#### 5.3 Conteos ampliados en `overview` anual (extensión + resumen por curso)

- **Extensión en `GET /api/v1/academic-years/:id/overview` (L168):**
  - Mantener los campos existentes de `academicYearOverviewSchema` (`packages/contracts/src/academic.ts:115-128`) y agregar (en SQL con `groupBy`/`count`, sin cargar filas en memoria):
    ```ts
    paymentConfirmation: {
      confirmed: number;
      pendingPayment: number;
      paymentReview: number;
      unset: number;
    };
    activeTeachers: number;
    identificationPendingStudents: number;
    inconsistentEnrollments: number;
    ```
  - *Nota de compatibilidad:* como `academicYearOverviewSchema` usa `.strict()` (`academic.ts:128`), API y `@edupay/contracts` (y el `dist` compilado para `apps/web`) se actualizan juntos en el mismo corte de implementación.
- **Resumen de matrícula por curso (nuevo, para vista Matrícula 2027):** `GET /api/v1/academic-years/:id/enrollment-summary`
  - **Query DTO (`academicYearEnrollmentSummaryQuerySchema`):** `cursor?: UUID`, `limit?: number` (`1..100`, default `50`).
  - **Response DTO (`academicYearEnrollmentSummaryPageSchema`):**
    ```ts
    {
      items: Array<{
        courseId: UUID;
        courseLabel: string;
        courseStatus: CourseStatus;
        activeEnrollments: number;
        confirmed: number;
        pendingPayment: number;
        paymentReview: number;
        unsetPaymentConfirmation: number;
        identificationPending: number;
        inconsistentEnrollments: number;
      }>;
      nextCursor: UUID | null;
      totalCount?: number;
    }
    ```
  - **Agregación:** 100 % SQL (`COUNT(*) FILTER (WHERE ...)` o `groupBy` por `courseId`).

#### 5.4 Búsqueda tokenizada (extensión)

- **`GET /api/v1/students` y `GET /api/v1/teachers`:** hoy `academic.service.ts:665-679` y `academic.service.ts:881-895` aplican `contains` con el string completo en `OR` (`firstName`, `lastName`, `email`, `externalReference`), por lo que `"Juan Pérez"` no coincide con `firstName="Juan"` y `lastName="Pérez"`.
  - **Regla aprobada:** normalizar espacios, dividir `search` por whitespace y construir `AND` sobre los tokens donde cada token aplica `OR` (`contains`, `mode: 'insensitive'`) en `firstName`, `lastName`, `email` y `externalReference`.
  - **Límites estrictos:** `search` recortado de `1..160` caracteres (`personListQuerySchema`, `academic.ts:229`) y máximo **6 tokens**. Si una llamada directa a la API envía **más de 6 tokens**, la API **responde `400 Bad Request`**. El BFF del Panel de Dirección normaliza espacios y recorta a ≤ 6 tokens antes de llamar a la API.
  - **Privacidad:** **nunca** busca por `nationalId` (RUN/IPE) en un `GET`; para RUN/IPE exacto se usa `POST /api/v1/student-admissions/lookup`.
- **`GET /api/v1/courses`:** agregar `search?: string` (`trim().min(1).max(160)`, máx. 6 tokens, `400` si excede 6) a `courseListQuerySchema` (`academic.ts:304-307`), filtrando sobre `label` (y `code` si aplica) con `contains` `insensitive`.

#### 5.5 Filtros adicionales en listados de alumnos y nómina (extensión)

- **`GET /api/v1/students` (`studentListQuerySchema`, `academic.ts:237-240`):**
  - Agregar `courseId?: UUID` (requiere `academicYearId` o filtra por matrícula activa del curso).
  - Agregar `paymentConfirmation?: 'PENDING_PAYMENT' | 'CONFIRMED' | 'PAYMENT_REVIEW' | 'UNSET'` (requiere `academicYearId` cuando se filtra estado de matrícula anual).
  - En `studentYearEnrollmentSchema` (`academic.ts:590-596`), agregar `paymentConfirmation: enrollmentPaymentConfirmationSchema.nullable().optional()`.
- **`GET /api/v1/courses/:id/roster` (`academic.controller.ts:568`):**
  - Extender query (hoy `cursorQuerySchema`) a `courseRosterQuerySchema`: `cursor?`, `limit?` (`1..100`, default `50`), `search?: string` (`trim().min(1).max(160)`, máx. 6 tokens, `400` si excede 6, sobre `student`), `paymentConfirmation?: 'PENDING_PAYMENT' | 'CONFIRMED' | 'PAYMENT_REVIEW' | 'UNSET'`, `identificationPending?: 'true'`.

### 6. Manejo de `DIRECTIVO` y alta de cuentas en `apps/web`

#### A. Sesión y redirección informativa en `apps/web/src/auth`

Un usuario con rol `DIRECTIVO` que ingrese a `academico.edupay.baselogic.cl` **nunca** debe ver un error `403`/`500` ni el workspace docente o DIE:

1. **`apps/web/src/auth/current-session.ts:5-8`:**
   - Agregar `'DIRECTIVO'` al tipo unión `IdentityRole`.
   - Agregar `'directivo'` a `WorkspaceKind` (como workspace exclusivamente informativo/redirección).
2. **`apps/web/src/auth/session-provider.tsx:71-126`:**
   - Agregar `'DIRECTIVO'` en `supportedRoles` (L101-112).
   - En `roleWorkspace` (L71-83): mantener el orden de prioridad actual (`TENANT_ADMIN`, `TEACHER`, `STAFF`, `STUDENT`). Solo si el usuario **no** tiene ninguno de esos roles académicos y sí tiene `DIRECTIVO`, retornar `{ workspace: 'directivo', roleLabel: 'Dirección' }`.
   - En `destinationForRoles` (L85-91): si el usuario solo tiene `DIRECTIVO`, retornar `/panel-direccion` (ruta informativa dedicada en `apps/web`).
   - En `trustedSession` (L114-126): al devolver `mapped` no nulo, deja de lanzar `IdentityApiError` `403`.
3. **Vista informativa `/panel-direccion` y configuración (`apps/web/src/config/environment.ts`):**
   - Agregar `NEXT_PUBLIC_EXECUTIVE_PANEL_URL` (opcional, `z.string().url()`, HTTPS obligatorio en producción; valor productivo acordado: `https://direccion.edupay.baselogic.cl`, quedando la configuración de DNS y Coolify del panel para un corte de publicación posterior con autorización aparte).
   - Si un usuario con `workspace === 'directivo'` entra a `/administracion`, `/docente`, `/die` o `/estudiante`, redirigirlo a `/panel-direccion`.
   - La vista muestra un aviso claro en español (sin errores ni acciones de escritura), un enlace externo al Panel de Dirección (cuando `NEXT_PUBLIC_EXECUTIVE_PANEL_URL` esté configurada) y el botón para cerrar sesión.

#### B. Alta de cuentas `DIRECTIVO` en la UI de Académico (solo `TENANT_ADMIN`)

Por decisión aprobada el 2026-12-17, el alta de cuentas `DIRECTIVO` se incorpora a la UI de Académico como parte del corte de implementación, **visible únicamente para `TENANT_ADMIN`**:

1. **`apps/web/src/auth/session-provider.tsx:52-56, 388-399`:** ampliar el tipo de `role` en `provisionMembership` de `'STUDENT' | 'TEACHER'` a `'STUDENT' | 'TEACHER' | 'DIRECTIVO'`.
2. **`apps/web/src/identity/identity-client.ts:7-12, 70`:** agregar `'DIRECTIVO'` a `identityRoleSchema` (usado por `provisionedMembershipSchema` en L70) para que la respuesta de `POST /api/v1/tenants/{tenantId}/memberships` pase la validación Zod.
3. **`apps/web/src/components/account-provisioning.tsx:64, 83` y sección administrativa de `apps/web/src/features/academic-admin/`:** hoy `AccountProvisioning` solo crea `'STUDENT'` o `'TEACHER'` (`const role = kind === 'student' ? 'STUDENT' : 'TEACHER'`, L83) y vincula la cuenta creada con una ficha `Student`/`Teacher` de Académico. Para `DIRECTIVO`, exponer un alta de cuenta directiva **solo visible a `TENANT_ADMIN`** que reutiliza el flujo existente de `provisionMembership` + invitación por correo o reto de activación de un solo uso (`inviteMembership` / `createActivationChallenge`), **sin** paso de vínculo a entidad académica (`Student`/`Teacher`), porque `DIRECTIVO` es únicamente una membership de tenant en Identity.

### 7. Propuesta de cambios en `packages/contracts` (solo documental)

*Nota:* `packages/contracts/src/*.ts` no duplica hoy `identityRoles`. En este corte no se edita ningún archivo de `packages/contracts`. En el corte de implementación se deberá modificar `packages/contracts/src/academic.ts` (y ejecutar `pnpm --filter @edupay/contracts build` antes de probar `apps/web`):

- `academicYearOverviewSchema` (L115-128): agregar `paymentConfirmation`, `activeTeachers`, `identificationPendingStudents`, `inconsistentEnrollments`.
- `studentListQuerySchema` (L237-240): agregar `courseId?` y `paymentConfirmation?`.
- `courseListQuerySchema` (L304-307): agregar `search?`.
- `studentYearEnrollmentSchema` (L590-596): agregar `paymentConfirmation: enrollmentPaymentConfirmationSchema.nullable().optional()`.
- Nuevos schemas exportados:
  - `paymentConfirmationFilterSchema` (`enrollmentPaymentConfirmationSchema` + `'UNSET'`)
  - `studentEnrollmentHistoryQuerySchema`, `studentEnrollmentHistoryItemSchema`, `studentEnrollmentHistoryPageSchema`
  - `studentEffectiveCourseSubjectsQuerySchema`
  - `teacherCourseSubjectsQuerySchema`, `teacherCourseSubjectItemSchema`, `teacherCourseSubjectsPageSchema`
  - `academicYearEnrollmentSummaryQuerySchema`, `academicYearEnrollmentSummaryItemSchema`, `academicYearEnrollmentSummaryPageSchema`
  - `courseRosterQuerySchema`

## Pruebas mínimas obligatorias (corte de implementación)

- **Autorización y `DIRECTIVO`:** JWT con `DIRECTIVO` aceptado en todos los `GET` de la sección 3.A y en los endpoints nuevos de la sección 5; rechazado (`403`) en **todas** las mutaciones (`POST`/`PATCH`/`PUT`/`DELETE`), en `GET /api/v1/courses/:sourceCourseId/rollover-drafts/:targetAcademicYearId`, en `GET /api/v1/die/*` (`403`), y en `student-context/*` / `teacher-context/*` (`403`/`404`).
- **Aislamiento de tenant:** selector cross-tenant distinto al del JWT rechazado con `403` (2 tenants sintéticos).
- **Sesión revocada y RUN/IPE:** `GET /api/v1/students/:id/details` y `POST /api/v1/student-admissions/lookup` rechazan sesiones revocadas (`@RequireCurrentIdentityStatus()`), emiten evento vía `ACADEMIC_AUDIT_PORT` (`STUDENT_NATIONAL_ID_REVEALED`) comprobando que el evento y los logs **no** contienen el RUN/IPE, y devuelven `Cache-Control: private, no-store`.
- **Contratos y paginación:** verificación de cursor determinista, `limit` máx. y ausencia de N+1 en `/teachers/:id/course-subjects`, `/students/:id/enrollments` y `/academic-years/:id/enrollment-summary`.
- **Búsqueda tokenizada:** `"Juan Pérez"` encuentra `firstName="Juan"`, `lastName="Pérez"`; `> 6` tokens rechazado con `400`; un RUN en `GET /api/v1/students?search=` **no** hace match.
- **Web (`apps/web/src/auth/session-provider.spec.tsx` y `apps/web/src/components/account-provisioning.spec.tsx`):** `DIRECTIVO` único redirige a `/panel-direccion` (sin error `403` ni acceso a `/docente` o `/die`); un usuario con `TEACHER` + `DIRECTIVO` mantiene acceso a `/docente`; el alta de cuentas `DIRECTIVO` es visible y operable únicamente para `TENANT_ADMIN` (envía `roles: ['DIRECTIVO']`, parsea la respuesta con `identityRoleSchema` y no intenta vincular `Student`/`Teacher`).

## Orden de despliegue obligatorio y rollback

> **Motivo crítico:** EduPay Académico valida el claim `roles` del JWT con un `z.enum(identityRoles)` estricto (`EduPayAcademico/apps/api/src/identity/jwks-identity-access-token-verifier.ts:23`). Si EduPay Identity emite un token con `DIRECTIVO` antes de desplegar Académico actualizado, Académico rechazará ese JWT con `401 Unauthorized` (`The access token is invalid.`).

### Secuencia obligatoria

1. **EduPay Académico (primero, en paralelo con paso 2):** desplegar la versión de API y Web que acepta `DIRECTIVO` en `identityRoles`, incorpora `ReadAcademicStructure` / `academicReadScope()`, expone los endpoints de lectura acordados, audita la revelación de RUN/IPE mediante `ACADEMIC_AUDIT_PORT`, habilita el alta de cuentas `DIRECTIVO` solo para `TENANT_ADMIN` y muestra el aviso con enlace al Panel de Dirección en `apps/web` para usuarios `DIRECTIVO`. Confirmar que `IDENTITY_AUDIENCE` coincide con la audiencia académica existente (Académico ya acepta `aud` como string o arreglo en `jwks-identity-access-token-verifier.ts:15`).
2. **BL-002 (primero, en paralelo con paso 1):** desplegar `BL BACK` con `IdentityJwksReadGuard`, la exclusión segura `{ tenantId: null, isSuperAdmin: false }` en `TenantMiddleware` y el namespace `/api/integrations/executive/v1/*` configurado con `IDENTITY_ISSUER`, `IDENTITY_JWKS_URI` e `IDENTITY_EXECUTIVE_AUDIENCE=edupay-bl-executive-api`. El MVP de BL-002 **no** incluye cambios de esquema (los índices compuestos quedan diferidos y `RUN_MIGRATIONS` permanece `false`). Verificar que la autenticación local de la contadora no presenta regresiones.
3. **EduPay Identity (después de verificar pasos 1 y 2):** aplicar la migración aditiva idempotente de `RoleCode` (`DIRECTIVO`) tras verificar ledger, backup y ensayo en clon; desplegar Identity con soporte multi-audiencia (`JWT_AUDIENCE=edupay-academico-api,edupay-bl-executive-api`, exigiendo internamente la audiencia primaria) y el origen exacto `https://direccion.edupay.baselogic.cl` en `IDENTITY_TRUSTED_WEB_ORIGINS`. Verificar que los tokens existentes siguen siendo aceptados por Académico y que las rutas DIE excluyen `DIRECTIVO`.
4. **Habilitación final (solo tras verificar paso 3):** en un corte de publicación posterior con autorización específica para DNS y Coolify, desplegar la aplicación independiente `edupay-direccion` (Next.js + BFF) en `https://direccion.edupay.baselogic.cl` y, recién entonces, provisionar/asignar las primeras memberships con rol `DIRECTIVO` y ejecutar las pruebas de humo con datos sintéticos.

### Rollback por servicio

- **Panel de Dirección (`edupay-direccion`):** detener o revertir el servicio/imagen en Coolify. No almacena datos de dominio propios; Académico, Identity y BL-002 siguen operando sin cambios.
- **Memberships `DIRECTIVO`:** revocar o suspender las memberships `DIRECTIVO` desde Identity (corta las sesiones activas y el refresh; los access tokens vigentes expiran como máximo en `JWT_ACCESS_TTL_SECONDS`, ≤ 600 s).
- **EduPay Identity:** revertir la configuración (`JWT_AUDIENCE` de vuelta al valor único `edupay-academico-api` y retirar `https://direccion.edupay.baselogic.cl` de `IDENTITY_TRUSTED_WEB_ORIGINS`) y la imagen al digest anterior pinneado. **No** eliminar el valor `'DIRECTIVO'` del enum PostgreSQL `RoleCode` (PostgreSQL no soporta `DROP VALUE` de forma segura; el valor inactivo en el enum es inocuo si ninguna membership lo usa).
- **BL-002:** revertir la imagen de `BL BACK` al digest anterior pinneado y retirar las variables `IDENTITY_*` nuevas. Los endpoints ejecutivos dejan de responder, no hay cambios de esquema que revertir en el MVP y la autenticación local de la contadora permanece intacta.
- **EduPay Académico:** revertir las imágenes de API/Web al digest anterior pinneado **únicamente después** de confirmar que Identity no está emitiendo tokens con `DIRECTIVO` ni con audiencias incompatibles (paso de rollback de Identity y revocación de memberships completados).

## Estado de decisiones

Todas las decisiones de alcance de `ADR-0030` quedaron cerradas y aceptadas el **2026-12-17**:

- Auditoría de revelación RUN/IPE reutiliza `ACADEMIC_AUDIT_PORT` / `CorrelatedAcademicAuditLogger` (`academic-audit.port.ts:5, 37-54`) vía `recordAudit()` (`academic.service.ts:2870-2884`), sin guardar el RUN/IPE y sin tabla nueva.
- Búsqueda tokenizada rechaza con `400` más de 6 tokens; el BFF normaliza y recorta antes de llamar.
- Alta de cuentas `DIRECTIVO` incluida en la UI de Académico solo para `TENANT_ADMIN` (`account-provisioning.tsx`, `session-provider.tsx`, `identity-client.ts`).
- Origen del panel: `https://direccion.edupay.baselogic.cl` (DNS y Coolify en un corte de publicación posterior, con autorización aparte).

## Nota de implementación (corte 4, 2026-12-18)

Implementado en la rama `codex/panel-direccion-academico`, sin cambios de esquema Prisma ni migraciones.

- **API:** `DIRECTIVO` en `identityRoles` y en `AccessTenant`; `ReadAcademicStructure` (`academic-structure:read`) para `TENANT_ADMIN` y `DIRECTIVO`; `academicReadScope()` solo en los `GET` abiertos y en `POST /student-admissions/lookup` (búsqueda exacta por RUN/IPE, ahora auditada como `STUDENT_NATIONAL_ID_LOOKED_UP`). Las mutaciones conservan `AdministerAcademicStructure` y `adminScope()`. `GET /students/:id/details` exige `@RequireCurrentIdentityStatus()` y registra `STUDENT_NATIONAL_ID_REVEALED` sin RUN/IPE. Endpoints nuevos: `GET /academic-years/:id/enrollment-summary`, `GET /students/:id/enrollments`, `GET /teachers/:id/course-subjects`; extendidos: overview del año, listado de alumnos (`courseId`, `paymentConfirmation`), roster por curso y búsqueda tokenizada (máximo 6 términos, `400` si hay más).
- **Pruebas:** `test/directivo-capability-metadata.e2e-spec.ts` recorre la metadata de todos los controladores y falla si un handler distinto de `GET` acepta `ReadAcademicStructure` (única excepción explícita: el `POST` de búsqueda exacta) o si cambia la lista de rutas abiertas; `test/directivo-read.e2e-spec.ts` ejercita cada ruta contra PostgreSQL con datos sintéticos.
- **Web:** `DIRECTIVO` en el cliente de sesión y en `identityRoleSchema`; una cuenta solo `DIRECTIVO` aterriza en `/panel-direccion` (aviso informativo con enlace opcional `NEXT_PUBLIC_EXECUTIVE_PANEL_URL`) y se redirige desde `/administracion`, `/docente`, `/die` y `/estudiante`; la opción «Crear acceso de Dirección» (componente `directivo-account-provisioning.tsx`) solo aparece a `TENANT_ADMIN`, no pide ficha de alumno ni de profesor.
- **Sin cambios:** `scripts/verify-die-migration-runners.ps1` fija las cuatro migraciones de Identity del release DIE y no se modifica; la migración `DIRECTIVO` de Identity pertenece a su propio corte y debe validarse con su propio ensayo en clon.
