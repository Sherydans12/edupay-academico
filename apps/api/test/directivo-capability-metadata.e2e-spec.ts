import { RequestMethod, type Type } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { REQUIRED_CAPABILITIES } from '../src/authorization/authorization.constants';
import {
  capabilityRoles,
  TenantCapability,
} from '../src/authorization/authorization.types';
import { REQUIRES_CURRENT_IDENTITY_STATUS } from '../src/identity/high-risk-identity.constants';
import { IdentityJwksFixture } from './support/identity-jwks.fixture';

interface RouteMetadata {
  readonly capabilities: readonly TenantCapability[] | undefined;
  readonly controller: string;
  readonly handler: string;
  readonly httpMethod: string;
  readonly path: string;
  readonly requiresCurrentIdentityStatus: boolean;
}

/**
 * ADR-0030 §3.A and §3.B. This list is the contract: opening one more handler
 * to `ReadAcademicStructure` must be a deliberate edit of this test and of the
 * ADR, never a side effect.
 */
const approvedReadRoutes = [
  'GET academic-preparation/status',
  'GET academic-years',
  'GET academic-years/:id',
  'GET academic-years/:id/enrollment-summary',
  'GET academic-years/:id/overview',
  'GET course-enrollments/inconsistent',
  'GET course-subjects',
  'GET course-subjects/:id/teachers',
  'GET courses',
  'GET courses/:id',
  'GET courses/:id/roster',
  'GET courses/:id/roster/summary',
  'GET students',
  'GET students/:id',
  'GET students/:id/details',
  'GET students/:id/effective-course-subjects',
  'GET students/:id/enrollments',
  'GET subjects',
  'GET subjects/:id',
  'GET teachers',
  'GET teachers/:id',
  'GET teachers/:id/course-subjects',
  'GET tenant',
  'POST student-admissions/lookup',
];

/** The single handler that is not a GET: a side-effect-free, audited lookup. */
const approvedNonGetRoute = 'POST student-admissions/lookup';

describe('DIRECTIVO read capability metadata (ADR-0030)', () => {
  const fixture = new IdentityJwksFixture();
  const routes: RouteMetadata[] = [];
  let close: () => Promise<void>;

  beforeAll(async () => {
    await fixture.start();
    for (const [key, value] of Object.entries(fixture.environment())) {
      vi.stubEnv(key, value);
    }
    const { AppModule } = await import('../src/app.module');
    const testingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    close = () => testingModule.close();

    const controllers = new Set<Type<unknown>>();
    for (const nestModule of testingModule.get(ModulesContainer).values()) {
      for (const wrapper of nestModule.controllers.values()) {
        if (wrapper.metatype)
          controllers.add(wrapper.metatype as Type<unknown>);
      }
    }
    for (const controller of controllers) {
      const controllerPath = Reflect.getMetadata(PATH_METADATA, controller) as
        string | string[] | undefined;
      const classCapabilities = Reflect.getMetadata(
        REQUIRED_CAPABILITIES,
        controller,
      ) as readonly TenantCapability[] | undefined;
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        if (name === 'constructor') continue;
        const handler = (controller.prototype as Record<string, unknown>)[name];
        if (typeof handler !== 'function') continue;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as
          RequestMethod | undefined;
        if (method === undefined) continue;
        const handlerPath = Reflect.getMetadata(PATH_METADATA, handler) as
          string | string[];
        const join = (value: string | string[] | undefined) =>
          (Array.isArray(value) ? value[0] : value) ?? '';
        routes.push({
          // Same precedence as AuthorizationGuard: handler first, then class.
          capabilities:
            (Reflect.getMetadata(REQUIRED_CAPABILITIES, handler) as
              readonly TenantCapability[] | undefined) ?? classCapabilities,
          controller: controller.name,
          handler: name,
          httpMethod: RequestMethod[method]!,
          path: [join(controllerPath), join(handlerPath)]
            .flatMap((part) => part.split('/'))
            .filter((part) => part.length > 0)
            .join('/'),
          requiresCurrentIdentityStatus:
            Reflect.getMetadata(REQUIRES_CURRENT_IDENTITY_STATUS, handler) ===
            true,
        });
      }
    }
  });

  afterAll(async () => {
    await close?.();
    await fixture.close();
    vi.unstubAllEnvs();
  });

  const opensRead = (route: RouteMetadata) =>
    route.capabilities?.includes(TenantCapability.ReadAcademicStructure) ??
    false;

  it('discovers the application routes', () => {
    expect(routes.length).toBeGreaterThan(80);
  });

  it('fails if any handler that is not a GET accepts ReadAcademicStructure, but the approved lookup', () => {
    const offenders = routes
      .filter(opensRead)
      .filter((route) => route.httpMethod !== 'GET')
      .map((route) => `${route.httpMethod} ${route.path}`)
      .filter((route) => route !== approvedNonGetRoute);
    expect(offenders).toEqual([]);
  });

  it('keeps every mutation on the administrator capability or tighter', () => {
    const mutations = routes.filter(
      (route) =>
        route.httpMethod !== 'GET' &&
        `${route.httpMethod} ${route.path}` !== approvedNonGetRoute,
    );
    expect(mutations.length).toBeGreaterThan(30);
    for (const route of mutations) {
      expect(
        opensRead(route),
        `${route.controller}.${route.handler} must not accept ReadAcademicStructure`,
      ).toBe(false);
    }
  });

  it('opens exactly the endpoints approved by the ADR', () => {
    const open = routes
      .filter(opensRead)
      .map((route) => `${route.httpMethod} ${route.path}`)
      .sort();
    expect(open).toEqual([...approvedReadRoutes].sort());
    expect(
      routes
        .filter(opensRead)
        .every((route) => route.controller === 'AcademicAdminController'),
    ).toBe(true);
  });

  it('keeps the rollover draft, DIE and the personal contexts out of the read capability', () => {
    const closed = routes.filter(
      (route) =>
        route.path.startsWith('die') ||
        route.path.startsWith('student-context') ||
        route.path.startsWith('teacher-context') ||
        route.path.includes('rollover-drafts') ||
        route.path === 'course-subjects/:id/roster',
    );
    expect(closed.length).toBeGreaterThan(10);
    for (const route of closed) {
      expect(opensRead(route), `${route.httpMethod} ${route.path}`).toBe(false);
    }
    const draft = routes.find(
      (route) =>
        route.httpMethod === 'GET' && route.path.includes('rollover-drafts'),
    );
    expect(draft?.capabilities).toEqual([
      TenantCapability.AdministerAcademicStructure,
    ]);
  });

  it('revalidates the Identity session on the endpoints that carry a RUN/IPE', () => {
    for (const path of ['students/:id/details', 'student-admissions/lookup']) {
      const route = routes.find((candidate) => candidate.path === path);
      expect(route?.requiresCurrentIdentityStatus, path).toBe(true);
    }
    const preparation = routes.find(
      (route) => route.path === 'academic-preparation/status',
    );
    expect(preparation?.requiresCurrentIdentityStatus).toBe(true);
  });

  it('maps DIRECTIVO to read access only', () => {
    expect(capabilityRoles[TenantCapability.ReadAcademicStructure]).toEqual([
      'TENANT_ADMIN',
      'DIRECTIVO',
    ]);
    expect(capabilityRoles[TenantCapability.AccessTenant]).toContain(
      'DIRECTIVO',
    );
    for (const capability of [
      TenantCapability.AdministerAcademicStructure,
      TenantCapability.ManageLearningContent,
      TenantCapability.ViewTenantSubmissions,
    ]) {
      expect(
        (capabilityRoles[capability] as readonly string[]).includes(
          'DIRECTIVO',
        ),
        capability,
      ).toBe(false);
    }
  });
});
