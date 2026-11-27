import { z } from 'zod';
import { isAbsolute } from 'node:path';

const asymmetricJwtAlgorithms = [
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'EdDSA',
] as const;

const jwtAlgorithms = z
  .string()
  .default('RS256')
  .transform((value, context) => {
    const algorithms = [
      ...new Set(value.split(',').map((item) => item.trim())),
    ].filter((item) => item.length > 0);
    const invalid = algorithms.filter(
      (algorithm) =>
        !asymmetricJwtAlgorithms.includes(
          algorithm as (typeof asymmetricJwtAlgorithms)[number],
        ),
    );

    if (algorithms.length === 0 || invalid.length > 0) {
      context.addIssue({
        code: 'custom',
        message: `must contain only approved asymmetric algorithms: ${asymmetricJwtAlgorithms.join(', ')}`,
      });
      return z.NEVER;
    }

    return algorithms as (typeof asymmetricJwtAlgorithms)[number][];
  });

const postgresUrl = z.string().refine(
  (value) => {
    try {
      const protocol = new URL(value).protocol;
      return protocol === 'postgresql:' || protocol === 'postgres:';
    } catch {
      return false;
    }
  },
  { message: 'must be a PostgreSQL connection URL' },
);

const identityInternalBaseUrl = z
  .string()
  .url()
  .refine(
    (value) => {
      const url = new URL(value);
      return (
        (url.protocol === 'http:' || url.protocol === 'https:') &&
        url.username === '' &&
        url.password === '' &&
        url.search === '' &&
        url.hash === ''
      );
    },
    {
      message:
        'must be an HTTP(S) base URL without credentials, query, or fragment',
    },
  )
  .transform((value) => value.replace(/\/+$/, ''));

const optionalHttpOrigin = z.preprocess(
  (value) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  z
    .string()
    .url()
    .refine(
      (value) => {
        const url = new URL(value);
        return (
          (url.protocol === 'http:' || url.protocol === 'https:') &&
          url.username === '' &&
          url.password === '' &&
          (url.pathname === '' || url.pathname === '/') &&
          url.search === '' &&
          url.hash === ''
        );
      },
      { message: 'must be an exact HTTP(S) origin without credentials' },
    )
    .transform((value) => new URL(value).origin)
    .optional(),
);

const optionalIntegrationToken = z.preprocess(
  (value) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  z
    .string()
    .min(32)
    .max(512)
    .regex(/^\S+$/, { message: 'must not contain whitespace' })
    .optional(),
);

const optionalProjectionCredentials = z.preprocess(
  (value) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  z.string().max(16_384).optional(),
);

const trustedWebOrigins = z
  .string()
  .default('')
  .transform((value, context) => {
    const origins = value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0);
    const normalizedOrigins = new Set<string>();

    for (const origin of origins) {
      try {
        const parsed = new URL(origin);
        if (
          !['http:', 'https:'].includes(parsed.protocol) ||
          parsed.username ||
          parsed.password ||
          (parsed.pathname !== '' && parsed.pathname !== '/') ||
          parsed.search ||
          parsed.hash
        ) {
          context.addIssue({
            code: 'custom',
            message: 'must contain exact HTTP(S) origins only',
          });
          continue;
        }
        normalizedOrigins.add(parsed.origin);
      } catch {
        context.addIssue({
          code: 'custom',
          message: 'must contain exact HTTP(S) origins only',
        });
      }
    }

    return [...normalizedOrigins];
  });

const optionalStorageNumber = z.preprocess(
  (value) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  z.coerce.number().optional(),
);

const optionalNonEmptyString = z.preprocess(
  (value) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  z.string().min(1).optional(),
);

const retryScheduleSeconds = z
  .string()
  .default('60,300,900,3600,21600')
  .transform((value, context) => {
    const values = value.split(',').map((part) => Number(part.trim()));
    if (
      values.length === 0 ||
      values.some((part) => !Number.isInteger(part) || part < 1)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'must be a comma-separated list of positive seconds',
      });
      return z.NEVER;
    }
    return values;
  });

const environmentSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    API_HOST: z.string().min(1).default('0.0.0.0'),
    API_PORT: z.coerce.number().int().min(1).max(65_535).default(3001),
    DATABASE_URL: postgresUrl,
    IDENTITY_ISSUER: z.string().url(),
    IDENTITY_AUDIENCE: z.string().min(1),
    IDENTITY_JWKS_URI: z.string().url(),
    IDENTITY_JWT_ALGORITHMS: jwtAlgorithms,
    IDENTITY_CLOCK_SKEW_SECONDS: z.coerce
      .number()
      .int()
      .min(0)
      .max(120)
      .default(30),
    IDENTITY_JWKS_CACHE_MAX_AGE_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(3_600_000)
      .default(300_000),
    IDENTITY_JWKS_COOLDOWN_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(300_000)
      .default(30_000),
    IDENTITY_JWKS_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(500)
      .max(30_000)
      .default(5_000),
    IDENTITY_INTERNAL_BASE_URL: identityInternalBaseUrl,
    IDENTITY_INTERNAL_SERVICE_TOKEN: z
      .string()
      .trim()
      .min(43)
      .max(128)
      .regex(/^[A-Za-z0-9_-]+$/, {
        message:
          'must be a base64url-encoded secret containing at least 32 random bytes',
      }),
    IDENTITY_INTERNAL_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(30_000)
      .default(3_000),
    EDUPAY_INTEGRATION_BASE_URL: optionalHttpOrigin,
    EDUPAY_INTEGRATION_TOKEN: optionalIntegrationToken,
    EDUPAY_INTEGRATION_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(30_000)
      .default(5_000),
    EDUPAY_INTEGRATION_ALLOW_PRIVATE_HTTP: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    EDUPAY_SYNC_PAGE_SIZE: z.coerce.number().int().min(1).max(500).default(100),
    EDUPAY_SYNC_WORKER_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(300_000)
      .default(60_000),
    EDUPAY_SYNC_INCREMENTAL_INTERVAL_MINUTES: z.coerce
      .number()
      .int()
      .min(1)
      .max(10_080)
      .default(60),
    EDUPAY_SYNC_FULL_HOUR_UTC: z.coerce
      .number()
      .int()
      .min(0)
      .max(23)
      .default(2),
    EDUPAY_SYNC_MAX_RUN_ATTEMPTS: z.coerce
      .number()
      .int()
      .min(1)
      .max(5)
      .default(3),
    EDUPAY_SYNC_RETRY_SCHEDULE_SECONDS: retryScheduleSeconds,
    EDUPAY_SYNC_LEASE_SECONDS: z.coerce
      .number()
      .int()
      .min(30)
      .max(3_600)
      .default(900),
    EDUPAY_SYNC_ITEM_EVIDENCE_LIMIT: z.coerce
      .number()
      .int()
      .min(1)
      .max(5_000)
      .default(500),
    EDUPAY_SYNC_EVIDENCE_RETENTION_DAYS: z.coerce
      .number()
      .int()
      .min(1)
      .max(365)
      .default(30),
    ACADEMIC_TRUSTED_WEB_ORIGINS: trustedWebOrigins,
    STORAGE_ROOT: z.string().min(1).optional(),
    STORAGE_TEMP_ROOT: z.string().min(1).optional(),
    STORAGE_MIN_FREE_BYTES: optionalStorageNumber.pipe(
      z.number().finite().int().min(0).optional(),
    ),
    STORAGE_MIN_FREE_PERCENTAGE: optionalStorageNumber.pipe(
      z.number().finite().min(0).max(100).optional(),
    ),
    ACADEMIC_MALWARE_SCANNER: z.enum(['clamav', 'fake']),
    ACADEMIC_CLAMAV_HOST: optionalNonEmptyString,
    ACADEMIC_CLAMAV_PORT: z.preprocess(
      (value) =>
        typeof value === 'string' && value.trim() === '' ? undefined : value,
      z.coerce.number().int().min(1).max(65_535).optional(),
    ),
    ACADEMIC_CLAMAV_TIMEOUT_MS: z.preprocess(
      (value) =>
        typeof value === 'string' && value.trim() === '' ? undefined : value,
      z.coerce.number().int().min(250).max(30_000).optional(),
    ),
    ACADEMIC_MALWARE_SCAN_CONCURRENCY: z.coerce
      .number()
      .int()
      .min(1)
      .max(4)
      .default(2),
    ACADEMIC_RESEND_API_KEY: optionalNonEmptyString,
    ACADEMIC_EMAIL_FROM: z
      .string()
      .min(1)
      .default('EduPay Académico <no-reply@example.invalid>'),
    ACADEMIC_PUBLIC_BASE_URL: z.string().url().default('http://localhost:3001'),
    ACADEMIC_EMAIL_REPLY_TO: z.preprocess(
      (value) =>
        typeof value === 'string' && value.trim() === '' ? undefined : value,
      z.email().optional(),
    ),
    ACADEMIC_EMAIL_MODE: z.enum(['resend', 'fake']).default('resend'),
    NOTIFICATION_WORKER_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(300_000)
      .default(5_000),
    NOTIFICATION_WORKER_BATCH_SIZE: z.coerce
      .number()
      .int()
      .min(1)
      .max(500)
      .default(50),
    NOTIFICATION_MAX_DELIVERY_ATTEMPTS: z.coerce
      .number()
      .int()
      .min(1)
      .max(20)
      .default(5),
    NOTIFICATION_PROCESSING_LEASE_SECONDS: z.coerce
      .number()
      .int()
      .min(30)
      .max(86_400)
      .default(900),
    NOTIFICATION_RETRY_SCHEDULE_SECONDS: retryScheduleSeconds,
    ACADEMIC_FINANCIAL_PROJECTION_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    ACADEMIC_ENROLLMENT_PAYMENT_SCOPES: z
      .string()
      .default('')
      .transform((value) => value.split(',').map((scope) => scope.trim()).filter(Boolean))
      .pipe(z.array(z.string().refine((scope) => {
        const [tenant, year, extra] = scope.split('/');
        const uuid = z.uuid();
        return extra === undefined && uuid.safeParse(tenant).success && uuid.safeParse(year).success;
      }, 'Use a comma-separated list of canonical tenant UUID/year UUID pairs.')).max(100)),
    ACADEMIC_FINANCIAL_PROJECTION_S2S_CREDENTIALS:
      optionalProjectionCredentials,
    ACADEMIC_FINANCIAL_PROJECTION_CURSOR_SECRET: optionalIntegrationToken,
    ACADEMIC_FINANCIAL_PROJECTION_SNAPSHOT_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(86_400)
      .default(3_600),
    ACADEMIC_FINANCIAL_PROJECTION_PUBLISHER_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    BL_FINANCIAL_PROJECTION_BASE_URL: optionalHttpOrigin,
    BL_FINANCIAL_PROJECTION_SERVICE_KEY_ID: optionalNonEmptyString,
    BL_FINANCIAL_PROJECTION_SERVICE_TOKEN: optionalIntegrationToken,
    BL_FINANCIAL_PROJECTION_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(30_000)
      .default(5_000),
    BL_FINANCIAL_PROJECTION_MAX_ATTEMPTS: z.coerce
      .number()
      .int()
      .min(1)
      .max(20)
      .default(5),
    BL_FINANCIAL_PROJECTION_RETRY_SCHEDULE_SECONDS: retryScheduleSeconds,
  })
  .superRefine((environment, context) => {
    if (
      environment.ACADEMIC_MALWARE_SCANNER === 'clamav' &&
      (!environment.ACADEMIC_CLAMAV_HOST ||
        environment.ACADEMIC_CLAMAV_PORT === undefined ||
        environment.ACADEMIC_CLAMAV_TIMEOUT_MS === undefined)
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'ACADEMIC_CLAMAV_HOST, ACADEMIC_CLAMAV_PORT, and ACADEMIC_CLAMAV_TIMEOUT_MS must be configured when ClamAV is selected',
        path: ['ACADEMIC_MALWARE_SCANNER'],
      });
    }

    if (
      environment.ACADEMIC_ENROLLMENT_PAYMENT_SCOPES.length &&
      (!environment.ACADEMIC_FINANCIAL_PROJECTION_ENABLED ||
        !environment.ACADEMIC_FINANCIAL_PROJECTION_PUBLISHER_ENABLED)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['ACADEMIC_ENROLLMENT_PAYMENT_SCOPES'],
        message: 'requires financial projection and its publisher',
      });
    }

    if (environment.NODE_ENV !== 'production') {
      return;
    }

    if (environment.ACADEMIC_FINANCIAL_PROJECTION_ENABLED) {
      for (const key of [
        'ACADEMIC_FINANCIAL_PROJECTION_S2S_CREDENTIALS',
        'ACADEMIC_FINANCIAL_PROJECTION_CURSOR_SECRET',
      ] as const) {
        if (!environment[key]) {
          context.addIssue({
            code: 'custom',
            message:
              'must be configured when the financial projection is enabled',
            path: [key],
          });
        }
      }
    }
    if (environment.ACADEMIC_FINANCIAL_PROJECTION_PUBLISHER_ENABLED) {
      for (const key of [
        'BL_FINANCIAL_PROJECTION_BASE_URL',
        'BL_FINANCIAL_PROJECTION_SERVICE_KEY_ID',
        'BL_FINANCIAL_PROJECTION_SERVICE_TOKEN',
      ] as const) {
        if (!environment[key]) {
          context.addIssue({
            code: 'custom',
            message:
              'must be configured when the financial projection publisher is enabled',
            path: [key],
          });
        }
      }
    }

    if (!environment.EDUPAY_INTEGRATION_BASE_URL) {
      context.addIssue({
        code: 'custom',
        message: 'must be configured in production',
        path: ['EDUPAY_INTEGRATION_BASE_URL'],
      });
    } else if (
      new URL(environment.EDUPAY_INTEGRATION_BASE_URL).protocol !== 'https:' &&
      !environment.EDUPAY_INTEGRATION_ALLOW_PRIVATE_HTTP
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'must use HTTPS in production unless private HTTP is explicitly approved',
        path: ['EDUPAY_INTEGRATION_BASE_URL'],
      });
    }
    if (!environment.EDUPAY_INTEGRATION_TOKEN) {
      context.addIssue({
        code: 'custom',
        message: 'must be configured in production',
        path: ['EDUPAY_INTEGRATION_TOKEN'],
      });
    }

    if (environment.ACADEMIC_MALWARE_SCANNER !== 'clamav') {
      context.addIssue({
        code: 'custom',
        message: 'production requires ACADEMIC_MALWARE_SCANNER=clamav',
        path: ['ACADEMIC_MALWARE_SCANNER'],
      });
    }

    for (const key of ['IDENTITY_ISSUER', 'IDENTITY_JWKS_URI'] as const) {
      if (new URL(environment[key]).protocol !== 'https:') {
        context.addIssue({
          code: 'custom',
          message: 'must use HTTPS in production',
          path: [key],
        });
      }
    }
    for (const key of [
      'STORAGE_MIN_FREE_BYTES',
      'STORAGE_MIN_FREE_PERCENTAGE',
    ] as const) {
      if (environment[key] === undefined) {
        context.addIssue({
          code: 'custom',
          message: 'must be configured in production',
          path: [key],
        });
      }
    }
    if (environment.ACADEMIC_TRUSTED_WEB_ORIGINS.length === 0) {
      context.addIssue({
        code: 'custom',
        message:
          'must contain at least one exact trusted web origin in production',
        path: ['ACADEMIC_TRUSTED_WEB_ORIGINS'],
      });
    }
    for (const key of ['STORAGE_ROOT', 'STORAGE_TEMP_ROOT'] as const) {
      const value = environment[key];
      if (value === undefined) {
        context.addIssue({
          code: 'custom',
          message: 'must be configured in production',
          path: [key],
        });
      } else if (!isAbsolute(value)) {
        context.addIssue({
          code: 'custom',
          message: 'must be an absolute persistent path in production',
          path: [key],
        });
      }
    }
    if (
      environment.STORAGE_ROOT !== undefined &&
      environment.STORAGE_TEMP_ROOT !== undefined &&
      environment.STORAGE_ROOT === environment.STORAGE_TEMP_ROOT
    ) {
      context.addIssue({
        code: 'custom',
        message: 'must use a separate staging/temp path',
        path: ['STORAGE_TEMP_ROOT'],
      });
    }
    if (environment.ACADEMIC_EMAIL_MODE !== 'fake') {
      if (!environment.ACADEMIC_RESEND_API_KEY) {
        context.addIssue({
          code: 'custom',
          message: 'must be configured in production when Resend is enabled',
          path: ['ACADEMIC_RESEND_API_KEY'],
        });
      }
      if (new URL(environment.ACADEMIC_PUBLIC_BASE_URL).protocol !== 'https:') {
        context.addIssue({
          code: 'custom',
          message: 'must use HTTPS in production',
          path: ['ACADEMIC_PUBLIC_BASE_URL'],
        });
      }
    } else {
      context.addIssue({
        code: 'custom',
        message: 'fake email delivery is not allowed in production',
        path: ['ACADEMIC_EMAIL_MODE'],
      });
    }
  });

export type Environment = z.infer<typeof environmentSchema>;

export function validateEnvironment(
  environment: Record<string, unknown>,
): Environment {
  const result = environmentSchema.safeParse(environment);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Environment validation failed: ${details}`);
  }

  return result.data;
}
