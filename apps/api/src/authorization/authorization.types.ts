import type { IdentityRole } from '../identity/identity.types';

export enum TenantCapability {
  AccessTenant = 'tenant:access',
  AdministerAcademicStructure = 'academic-structure:administer',
  /** ADR-0030: read-only access to the academic structure (Panel de Dirección). */
  ReadAcademicStructure = 'academic-structure:read',
  ManageLearningContent = 'learning-content:manage',
  ViewTenantSubmissions = 'submissions:view-tenant',
}

export const capabilityRoles = Object.freeze({
  [TenantCapability.AccessTenant]: [
    'TENANT_ADMIN',
    'DIRECTIVO',
    'STAFF',
    'TEACHER',
    'STUDENT',
  ] as const,
  [TenantCapability.AdministerAcademicStructure]: ['TENANT_ADMIN'] as const,
  [TenantCapability.ReadAcademicStructure]: [
    'TENANT_ADMIN',
    'DIRECTIVO',
  ] as const,
  [TenantCapability.ManageLearningContent]: [
    'TENANT_ADMIN',
    'TEACHER',
  ] as const,
  [TenantCapability.ViewTenantSubmissions]: ['TENANT_ADMIN'] as const,
}) satisfies Readonly<Record<TenantCapability, readonly IdentityRole[]>>;
