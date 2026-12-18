'use client';

import { Alert, Button, Skeleton } from '@edupay/ui';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  clearIdentitySessionAdapter,
  configureIdentitySessionAdapter,
  type IdentityRole,
  type IdentitySessionAdapter,
  type TrustedCurrentSession,
  type WorkspaceKind,
} from '@/auth/current-session';
import { IdentitySessionContext } from '@/auth/session-context';
import { getClientEnvironment } from '@/config/environment';
import {
  IdentityApiError,
  IdentityBrowserClient,
  type ActivationChallenge,
  type IdentityMembership,
  type IdentityTokenResponse,
  type InvitationState,
  type ProvisionedMembership,
} from '@/identity/identity-client';

type SessionStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'error';

export interface IdentitySessionContextValue {
  status: SessionStatus;
  session: TrustedCurrentSession | null;
  memberships: readonly IdentityMembership[];
  login(input: {
    identifier: string;
    password: string;
    tenantHandle?: string;
    deviceLabel: string;
  }): Promise<TrustedCurrentSession>;
  logout(): Promise<void>;
  refresh(): Promise<string | null>;
  retryBootstrap(): Promise<void>;
  switchMembership(membershipId: string): Promise<TrustedCurrentSession>;
  provisionMembership(input: {
    institutionalUsername: string;
    email?: string;
    role: 'STUDENT' | 'TEACHER' | 'DIRECTIVO';
  }): Promise<ProvisionedMembership>;
  inviteMembership(membershipId: string): Promise<InvitationState>;
  createActivationChallenge(membershipId: string): Promise<ActivationChallenge>;
}

/** Informative landing page of the DIRECTIVO role (ADR-0030 §6.A). */
export const executivePanelNoticePath = '/panel-direccion';

/** Areas a DIRECTIVO-only account must never see: it is sent to the notice. */
const areasClosedToDirectivo = [
  '/administracion',
  '/docente',
  '/die',
  '/estudiante',
] as const;

function isWithinPath(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`);
}

const publicRoutes = new Set([
  '/',
  '/login',
  '/activate',
  '/activate-code',
  '/forgot-password',
  '/reset-password',
  '/componentes',
]);

function roleWorkspace(
  roles: readonly string[],
): { workspace: WorkspaceKind; roleLabel: string } | null {
  if (roles.includes('TENANT_ADMIN'))
    return { workspace: 'tenant-admin', roleLabel: 'Administración académica' };
  if (roles.includes('TEACHER'))
    return { workspace: 'teacher', roleLabel: 'Docente' };
  if (roles.includes('STAFF'))
    return { workspace: 'staff', roleLabel: 'Personal especialista' };
  if (roles.includes('STUDENT'))
    return { workspace: 'student', roleLabel: 'Estudiante' };
  // Only when the account has no academic role at all.
  if (roles.includes('DIRECTIVO'))
    return { workspace: 'directivo', roleLabel: 'Dirección' };
  return null;
}

export function destinationForRoles(roles: readonly string[]): string {
  if (roles.includes('TENANT_ADMIN')) return '/administracion';
  if (roles.includes('TEACHER')) return '/docente';
  if (roles.includes('STAFF')) return '/die';
  if (roles.includes('STUDENT')) return '/estudiante';
  if (roles.includes('DIRECTIVO')) return executivePanelNoticePath;
  return '/login';
}

function displayTenant(handle: string): string {
  return handle
    .split('-')
    .filter(Boolean)
    .map((part) => `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}`)
    .join(' ');
}

function supportedRoles(roles: readonly string[]): IdentityRole[] {
  return roles.filter((role): role is IdentityRole =>
    [
      'SYSTEM_ADMIN',
      'TENANT_ADMIN',
      'STAFF',
      'DIRECTIVO',
      'TEACHER',
      'STUDENT',
      'GUARDIAN',
    ].includes(role),
  );
}

function trustedSession(
  response: IdentityTokenResponse,
  userId: string,
): TrustedCurrentSession {
  const membership = response.activeMembership;
  const mapped = membership ? roleWorkspace(membership.roles) : null;
  if (!membership || !mapped) {
    throw new IdentityApiError({
      code: 'FORBIDDEN',
      message: 'No academic workspace is available.',
      status: 403,
    });
  }
  return {
    displayName: 'Cuenta EduPay',
    identityUserId: userId,
    membershipId: membership.membershipId,
    roles: supportedRoles(membership.roles),
    roleLabel: mapped.roleLabel,
    tenantDisplayName: displayTenant(membership.tenantHandle),
    tenantId: membership.tenantId,
    workspace: mapped.workspace,
  };
}

function isOrdinaryUnauthenticated(error: unknown): boolean {
  return (
    error instanceof IdentityApiError &&
    (error.status === 401 ||
      error.code === 'TOKEN_INVALID' ||
      error.code === 'UNAUTHENTICATED')
  );
}

export function useIdentitySession(): IdentitySessionContextValue | null {
  return useContext(IdentitySessionContext);
}

export function IdentitySessionProvider({
  children,
  client: suppliedClient,
}: {
  children: ReactNode;
  client?: IdentityBrowserClient;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [session, setSession] = useState<TrustedCurrentSession | null>(null);
  const [memberships, setMemberships] = useState<IdentityMembership[]>([]);
  const tokenRef = useRef<string | null>(null);
  const expiresAtRef = useRef(0);
  const refreshPromiseRef = useRef<Promise<string | null> | null>(null);
  const contextSwitchRef = useRef<Promise<TrustedCurrentSession> | null>(null);
  const client = useMemo(
    () =>
      suppliedClient ??
      new IdentityBrowserClient({
        baseUrl: getClientEnvironment().NEXT_PUBLIC_IDENTITY_BASE_URL,
      }),
    [suppliedClient],
  );

  const clearMemory = useCallback(() => {
    tokenRef.current = null;
    expiresAtRef.current = 0;
    setSession(null);
    setMemberships([]);
    setStatus('unauthenticated');
  }, []);

  const consumeToken = useCallback(
    async (response: IdentityTokenResponse): Promise<TrustedCurrentSession> => {
      tokenRef.current = response.accessToken;
      expiresAtRef.current = Date.now() + response.expiresIn * 1_000;
      try {
        const [profile, choices] = await Promise.all([
          client.me(response.accessToken),
          client.memberships(response.accessToken),
        ]);
        const nextSession = trustedSession(response, profile.userId);
        setSession(nextSession);
        setMemberships(choices);
        setStatus('authenticated');
        return nextSession;
      } catch (error) {
        tokenRef.current = null;
        expiresAtRef.current = 0;
        throw error;
      }
    },
    [client],
  );

  const refresh = useCallback(async (): Promise<string | null> => {
    if (contextSwitchRef.current) {
      await contextSwitchRef.current;
      return tokenRef.current;
    }
    if (refreshPromiseRef.current) return refreshPromiseRef.current;
    const operation = (async () => {
      try {
        const response = await client.refresh();
        await consumeToken(response);
        return response.accessToken;
      } catch (error) {
        if (isOrdinaryUnauthenticated(error)) {
          clearMemory();
          return null;
        }
        throw error;
      } finally {
        refreshPromiseRef.current = null;
      }
    })();
    refreshPromiseRef.current = operation;
    return operation;
  }, [clearMemory, client, consumeToken]);

  const retryBootstrap = useCallback(async () => {
    setStatus('loading');
    try {
      await refresh();
    } catch (error) {
      if (isOrdinaryUnauthenticated(error)) {
        clearMemory();
      } else {
        setStatus('error');
      }
    }
  }, [clearMemory, refresh]);

  const adapter = useMemo<IdentitySessionAdapter>(
    () => ({
      getCurrentSession: async () => session,
      getAccessToken: async () => {
        if (!tokenRef.current) return null;
        if (expiresAtRef.current > Date.now() + 30_000) return tokenRef.current;
        return refresh();
      },
      refreshAccessToken: refresh,
      clearSession: async () => clearMemory(),
    }),
    [clearMemory, refresh, session],
  );

  useEffect(() => {
    configureIdentitySessionAdapter(adapter);
    return () => clearIdentitySessionAdapter();
  }, [adapter]);

  useEffect(() => {
    const timer = window.setTimeout(() => void retryBootstrap(), 0);
    return () => window.clearTimeout(timer);
  }, [retryBootstrap]);

  const requiredRole = pathname.startsWith('/administracion')
    ? 'TENANT_ADMIN'
    : pathname.startsWith('/docente')
      ? 'TEACHER'
      : pathname.startsWith('/estudiante')
        ? 'STUDENT'
        : isWithinPath(pathname, executivePanelNoticePath)
          ? 'DIRECTIVO'
          : null;
  // A DIRECTIVO-only account has no workspace here: every academic area,
  // including DIE (which has no required role of its own), leads to the notice.
  const directivoOutsideNotice =
    session?.workspace === 'directivo' &&
    areasClosedToDirectivo.some((base) => isWithinPath(pathname, base));

  useEffect(() => {
    const isPublic = publicRoutes.has(pathname);
    if (status === 'unauthenticated') {
      if (pathname === '/') {
        router.replace('/login');
      } else if (!isPublic) {
        const returnTo = pathname.startsWith('/') ? pathname : '/';
        router.replace(`/login?returnTo=${encodeURIComponent(returnTo)}`);
      }
    }
    if (status === 'authenticated' && session) {
      if (pathname === '/login' || pathname === '/') {
        router.replace(destinationForRoles(session.roles));
      }
    }
    if (status === 'authenticated' && session) {
      if (requiredRole && !session.roles.includes(requiredRole)) {
        router.replace(destinationForRoles(session.roles));
      } else if (directivoOutsideNotice) {
        router.replace(executivePanelNoticePath);
      }
    }
  }, [directivoOutsideNotice, pathname, requiredRole, router, session, status]);

  const login = useCallback(
    async (input: {
      identifier: string;
      password: string;
      tenantHandle?: string;
      deviceLabel: string;
    }) => {
      const response = await client.login({
        identifier: input.identifier,
        password: input.password,
        ...(input.tenantHandle ? { tenantHandle: input.tenantHandle } : {}),
        device: { label: input.deviceLabel },
      });
      return consumeToken(response);
    },
    [client, consumeToken],
  );

  const logout = useCallback(async () => {
    const token = tokenRef.current;
    try {
      if (token) await client.logout(token);
    } finally {
      clearMemory();
      router.replace('/login');
    }
  }, [clearMemory, client, router]);

  const switchMembership = useCallback(
    async (membershipId: string) => {
      if (contextSwitchRef.current) return contextSwitchRef.current;
      const operation = (async () => {
        // Let an already-started refresh finish before replacing its token.
        if (refreshPromiseRef.current) await refreshPromiseRef.current;
        const token = tokenRef.current;
        if (!token)
          throw new IdentityApiError({
            code: 'TOKEN_INVALID',
            message: 'The access token is unavailable.',
            status: 401,
          });
        // Remove the previous tenant's mounted views while Identity switches
        // context and loads the replacement profile.
        setStatus('loading');
        setSession(null);
        setMemberships([]);
        const response = await client.switchContext(token, membershipId);
        return consumeToken(response);
      })();
      contextSwitchRef.current = operation;
      try {
        return await operation;
      } catch (error) {
        setStatus('error');
        throw error;
      } finally {
        if (contextSwitchRef.current === operation)
          contextSwitchRef.current = null;
      }
    },
    [client, consumeToken],
  );

  const requireManagementContext = useCallback(() => {
    if (
      !tokenRef.current ||
      !session ||
      !session.roles.includes('TENANT_ADMIN')
    ) {
      throw new IdentityApiError({
        code: 'FORBIDDEN',
        message: 'Tenant administration is required.',
        status: 403,
      });
    }
    return { accessToken: tokenRef.current, tenantId: session.tenantId };
  }, [session]);

  const value = useMemo<IdentitySessionContextValue>(
    () => ({
      status,
      session,
      memberships,
      login,
      logout,
      refresh,
      retryBootstrap,
      switchMembership,
      provisionMembership: async (input) => {
        const context = requireManagementContext();
        return client.provisionMembership(
          context.accessToken,
          context.tenantId,
          {
            institutionalUsername: input.institutionalUsername,
            ...(input.email ? { email: input.email } : {}),
            roles: [input.role],
          },
        );
      },
      inviteMembership: async (membershipId) => {
        const context = requireManagementContext();
        return client.inviteMembership(
          context.accessToken,
          context.tenantId,
          membershipId,
        );
      },
      createActivationChallenge: async (membershipId) => {
        const context = requireManagementContext();
        return client.createActivationChallenge(
          context.accessToken,
          context.tenantId,
          membershipId,
        );
      },
    }),
    [
      client,
      login,
      logout,
      memberships,
      refresh,
      requireManagementContext,
      retryBootstrap,
      session,
      status,
      switchMembership,
    ],
  );

  const isPublic = publicRoutes.has(pathname);
  let content = children;
  if (!isPublic && status === 'loading') {
    content = (
      <main
        aria-busy="true"
        aria-label="Restaurando sesión"
        className="session-gate"
      >
        <div>
          <Skeleton />
          <Skeleton />
          <p>Restaurando tu sesión segura…</p>
        </div>
      </main>
    );
  } else if (!isPublic && status === 'error') {
    content = (
      <main className="session-gate">
        <Alert
          action={
            <Button onClick={() => void retryBootstrap()} variant="secondary">
              Reintentar
            </Button>
          }
          title="No pudimos restaurar tu sesión"
          tone="error"
        >
          Revisa tu conexión. Tu información académica permanece protegida y aún
          no se ha mostrado.
        </Alert>
      </main>
    );
  } else if (
    !isPublic &&
    status === 'authenticated' &&
    ((requiredRole && !session?.roles.includes(requiredRole)) ||
      directivoOutsideNotice)
  ) {
    content = (
      <main
        aria-busy="true"
        aria-label="Abriendo tu espacio"
        className="session-gate"
      >
        <p>Abriendo tu espacio académico…</p>
      </main>
    );
  } else if (!isPublic && status === 'unauthenticated') {
    content = (
      <main
        aria-busy="true"
        aria-label="Redirigiendo al inicio de sesión"
        className="session-gate"
      >
        <p>Abriendo el inicio de sesión…</p>
      </main>
    );
  }

  return (
    <IdentitySessionContext.Provider value={value}>
      {pathname.startsWith('/docente') && session ? (
        <Fragment key={session.membershipId}>{content}</Fragment>
      ) : (
        content
      )}
    </IdentitySessionContext.Provider>
  );
}
