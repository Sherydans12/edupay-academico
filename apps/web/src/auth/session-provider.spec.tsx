import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useEffect, useState } from 'react';

import {
  IdentityApiError,
  type IdentityBrowserClient,
} from '@/identity/identity-client';
import {
  destinationForRoles,
  IdentitySessionProvider,
  useIdentitySession,
} from './session-provider';

const navigation = vi.hoisted(() => ({
  pathname: '/estudiante',
  push: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
}));

const membership = {
  membershipId: 'membership-1',
  tenantId: 'tenant-1',
  tenantHandle: 'colegio-conquistadores',
  status: 'ACTIVE' as const,
  roles: ['STUDENT'],
};
const token = {
  accessToken: 'access-token',
  tokenType: 'Bearer' as const,
  expiresIn: 600,
  sessionId: 'session-1',
  activeMembership: membership,
};
const profile = {
  userId: 'user-1',
  status: 'ACTIVE' as const,
  platformRoles: [],
  session: {
    id: 'session-1',
    authenticatedAt: '2026-08-09T12:00:00Z',
    activeMembership: membership,
  },
};

function fakeClient(
  overrides: Record<string, unknown> = {},
): IdentityBrowserClient {
  return {
    refresh: vi.fn(async () => token),
    me: vi.fn(async () => profile),
    memberships: vi.fn(async () => [membership]),
    login: vi.fn(async () => token),
    logout: vi.fn(async () => undefined),
    switchContext: vi.fn(async () => token),
    provisionMembership: vi.fn(),
    inviteMembership: vi.fn(),
    createActivationChallenge: vi.fn(),
    ...overrides,
  } as unknown as IdentityBrowserClient;
}

function Probe() {
  const auth = useIdentitySession();
  return (
    <div>
      <span>{auth?.session?.membershipId ?? 'no-session'}</span>
      <button
        onClick={() => void Promise.all([auth?.refresh(), auth?.refresh()])}
      >
        refresh twice
      </button>
      <button onClick={() => void auth?.logout()}>logout</button>
      <button
        onClick={() =>
          void auth?.login({
            identifier: 'sofia',
            password: 'secret',
            deviceLabel: 'Chrome en Windows',
          })
        }
      >
        login
      </button>
      <button onClick={() => void auth?.switchMembership('membership-2')}>
        switch
      </button>
    </div>
  );
}

afterEach(() => {
  cleanup();
  navigation.pathname = '/estudiante';
  navigation.push.mockReset();
  navigation.replace.mockReset();
  vi.restoreAllMocks();
});

describe('IdentitySessionProvider', () => {
  it('clears teacher-local view state when the active membership changes', async () => {
    navigation.pathname = '/docente';
    const first = { ...membership, roles: ['TEACHER' as const] };
    const second = {
      ...first,
      membershipId: 'membership-2',
      tenantId: 'tenant-2',
    };
    const client = fakeClient({
      refresh: vi.fn(async () => ({ ...token, activeMembership: first })),
      switchContext: vi.fn(async () => ({
        ...token,
        activeMembership: second,
      })),
    });
    function LocalState() {
      const [count, setCount] = useState(0);
      return <button onClick={() => setCount(count + 1)}>local:{count}</button>;
    }
    render(
      <IdentitySessionProvider client={client}>
        <Probe />
        <LocalState />
      </IdentitySessionProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'local:0' }));
    expect(screen.getByRole('button', { name: 'local:1' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'switch' }));
    expect(await screen.findByText('membership-2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'local:0' })).toBeTruthy();
  });
  it('hides the previous tenant while a context switch is pending', async () => {
    navigation.pathname = '/docente';
    const first = { ...membership, roles: ['TEACHER' as const] };
    const second = {
      ...first,
      membershipId: 'membership-2',
      tenantId: 'tenant-2',
    };
    let completeSwitch!: (value: typeof token) => void;
    const client = fakeClient({
      refresh: vi.fn(async () => ({ ...token, activeMembership: first })),
      switchContext: vi.fn(
        () =>
          new Promise<typeof token>((resolve) => {
            completeSwitch = resolve;
          }),
      ),
    });
    render(
      <IdentitySessionProvider client={client}>
        <Probe />
        <h1>Datos del primer tenant</h1>
      </IdentitySessionProvider>,
    );
    expect(await screen.findByText('Datos del primer tenant')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'switch' }));
    expect(screen.queryByText('Datos del primer tenant')).toBeNull();
    expect(screen.getByLabelText('Restaurando sesión')).toBeTruthy();
    completeSwitch({ ...token, activeMembership: second });
    expect(await screen.findByText('membership-2')).toBeTruthy();
  });
  it('ignores a response from the previous tenant after the teacher tree remounts', async () => {
    navigation.pathname = '/docente';
    const first = { ...membership, roles: ['TEACHER' as const] };
    const second = {
      ...first,
      membershipId: 'membership-2',
      tenantId: 'tenant-2',
    };
    let resolveOld!: (value: string) => void;
    const oldResponse = new Promise<string>((resolve) => {
      resolveOld = resolve;
    });
    const client = fakeClient({
      refresh: vi.fn(async () => ({ ...token, activeMembership: first })),
      switchContext: vi.fn(async () => ({
        ...token,
        activeMembership: second,
      })),
    });
    function RemoteView() {
      const tenantId = useIdentitySession()?.session?.tenantId;
      const [value, setValue] = useState(() =>
        tenantId === 'tenant-2'
          ? 'Datos del segundo tenant'
          : 'Cargando datos docentes',
      );
      useEffect(() => {
        if (tenantId === 'tenant-1') void oldResponse.then(setValue);
      }, [tenantId]);
      return <p>{value}</p>;
    }
    render(
      <IdentitySessionProvider client={client}>
        <Probe />
        <RemoteView />
      </IdentitySessionProvider>,
    );
    expect(await screen.findByText('membership-1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'switch' }));
    expect(await screen.findByText('Datos del segundo tenant')).toBeTruthy();
    await act(async () => {
      resolveOld('Datos antiguos del primer tenant');
      await oldResponse;
    });
    expect(screen.queryByText('Datos antiguos del primer tenant')).toBeNull();
  });
  it('blocks protected content until refresh-cookie bootstrap resolves and keeps the token out of browser persistence', async () => {
    let resolveRefresh!: (value: typeof token) => void;
    const refresh = vi.fn(
      () =>
        new Promise<typeof token>((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    const client = fakeClient({ refresh });
    const localStorageWrite = vi.spyOn(Storage.prototype, 'setItem');

    render(
      <IdentitySessionProvider client={client}>
        <h1>Contenido protegido</h1>
      </IdentitySessionProvider>,
    );
    expect(
      screen.queryByRole('heading', { name: 'Contenido protegido' }),
    ).toBeNull();
    expect(screen.getByLabelText('Restaurando sesión')).toBeTruthy();

    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    resolveRefresh(token);
    expect(
      await screen.findByRole('heading', { name: 'Contenido protegido' }),
    ).toBeTruthy();
    expect(localStorageWrite).not.toHaveBeenCalled();
  });

  it('coordinates concurrent refresh requests into one Identity rotation', async () => {
    const client = fakeClient();
    render(
      <IdentitySessionProvider client={client}>
        <Probe />
      </IdentitySessionProvider>,
    );
    expect(await screen.findByText('membership-1')).toBeTruthy();
    vi.mocked(client.refresh).mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'refresh twice' }));
    await waitFor(() => expect(client.refresh).toHaveBeenCalledOnce());
  });

  it('clears the memory session and returns to login after real logout', async () => {
    const client = fakeClient();
    render(
      <IdentitySessionProvider client={client}>
        <Probe />
      </IdentitySessionProvider>,
    );
    expect(await screen.findByText('membership-1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'logout' }));

    await waitFor(() =>
      expect(client.logout).toHaveBeenCalledWith('access-token'),
    );
    expect(navigation.replace).toHaveBeenCalledWith('/login');
  });

  it('treats an ordinary expired refresh session as unauthenticated without a loop', async () => {
    const refresh = vi.fn(async () => {
      throw new IdentityApiError({
        code: 'TOKEN_INVALID',
        message: 'expired',
        status: 401,
      });
    });
    const client = fakeClient({ refresh });
    render(
      <IdentitySessionProvider client={client}>
        <h1>Privado</h1>
      </IdentitySessionProvider>,
    );

    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith(
        '/login?returnTo=%2Festudiante',
      ),
    );
    expect(refresh).toHaveBeenCalledOnce();
    expect(screen.queryByText('Privado')).toBeNull();
  });

  it('redirects an expired root session to login without a return loop', async () => {
    navigation.pathname = '/';
    const client = fakeClient({
      refresh: vi.fn().mockRejectedValue(
        new IdentityApiError({
          code: 'TOKEN_INVALID',
          message: 'expired',
          status: 401,
        }),
      ),
    });
    render(
      <IdentitySessionProvider client={client}>
        <Probe />
      </IdentitySessionProvider>,
    );
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith('/login'),
    );
    expect(client.refresh).toHaveBeenCalledOnce();
  });

  it('restores a valid root session and redirects to the student dashboard', async () => {
    navigation.pathname = '/';
    render(
      <IdentitySessionProvider client={fakeClient()}>
        <Probe />
      </IdentitySessionProvider>,
    );
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith('/estudiante'),
    );
    expect(await screen.findByText('membership-1')).toBeTruthy();
  });

  it('restores STAFF into the DIE workspace without a teacher workspace', async () => {
    navigation.pathname = '/';
    const staffMembership = {
      ...membership,
      membershipId: 'membership-staff',
      roles: ['STAFF'],
    };
    const staffToken = { ...token, activeMembership: staffMembership };
    const staffProfile = {
      ...profile,
      session: { ...profile.session, activeMembership: staffMembership },
    };
    render(
      <IdentitySessionProvider
        client={fakeClient({
          refresh: vi.fn(async () => staffToken),
          me: vi.fn(async () => staffProfile),
          memberships: vi.fn(async () => [staffMembership]),
        })}
      >
        <Probe />
      </IdentitySessionProvider>,
    );
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith('/die'),
    );
    expect(await screen.findByText('membership-staff')).toBeTruthy();
  });

  describe('DIRECTIVO', () => {
    const directivoMembership = {
      ...membership,
      membershipId: 'membership-directivo',
      roles: ['DIRECTIVO'],
    };
    const directivoClient = (roles: string[] = ['DIRECTIVO']) => {
      const active = { ...directivoMembership, roles };
      return fakeClient({
        refresh: vi.fn(async () => ({ ...token, activeMembership: active })),
        me: vi.fn(async () => ({
          ...profile,
          session: { ...profile.session, activeMembership: active },
        })),
        memberships: vi.fn(async () => [active]),
      });
    };

    it.each([
      '/administracion',
      '/administracion/personas',
      '/docente',
      '/die',
      '/estudiante',
    ])(
      'sends a DIRECTIVO-only session from %s to the executive notice without showing content',
      async (pathname) => {
        navigation.pathname = pathname;
        render(
          <IdentitySessionProvider client={directivoClient()}>
            <h1>Private academic content</h1>
          </IdentitySessionProvider>,
        );
        await waitFor(() =>
          expect(navigation.replace).toHaveBeenCalledWith('/panel-direccion'),
        );
        expect(screen.queryByText('Private academic content')).toBeNull();
      },
    );

    it('restores a DIRECTIVO from the root into the executive notice', async () => {
      navigation.pathname = '/';
      render(
        <IdentitySessionProvider client={directivoClient()}>
          <Probe />
        </IdentitySessionProvider>,
      );
      await waitFor(() =>
        expect(navigation.replace).toHaveBeenCalledWith('/panel-direccion'),
      );
    });

    it('keeps a DIRECTIVO on the notice and does not redirect it again', async () => {
      navigation.pathname = '/panel-direccion';
      render(
        <IdentitySessionProvider client={directivoClient()}>
          <h1>Executive notice</h1>
        </IdentitySessionProvider>,
      );
      expect(await screen.findByText('Executive notice')).toBeTruthy();
      expect(navigation.replace).not.toHaveBeenCalled();
    });

    it('does not give the notice to a student and sends them to their workspace', async () => {
      navigation.pathname = '/panel-direccion';
      render(
        <IdentitySessionProvider client={fakeClient()}>
          <h1>Executive notice</h1>
        </IdentitySessionProvider>,
      );
      await waitFor(() =>
        expect(navigation.replace).toHaveBeenCalledWith('/estudiante'),
      );
      expect(screen.queryByText('Executive notice')).toBeNull();
    });

    it('keeps the teacher workspace when the account also holds TEACHER', async () => {
      navigation.pathname = '/docente';
      render(
        <IdentitySessionProvider
          client={directivoClient(['DIRECTIVO', 'TEACHER'])}
        >
          <h1>Teacher view</h1>
        </IdentitySessionProvider>,
      );
      expect(await screen.findByText('Teacher view')).toBeTruthy();
      expect(navigation.replace).not.toHaveBeenCalledWith('/panel-direccion');
    });

    it('chooses the destination of a login by role', () => {
      expect(destinationForRoles(['DIRECTIVO'])).toBe('/panel-direccion');
      expect(destinationForRoles(['DIRECTIVO', 'TEACHER'])).toBe('/docente');
      expect(destinationForRoles(['DIRECTIVO', 'TENANT_ADMIN'])).toBe(
        '/administracion',
      );
    });
  });

  it('does not reveal teacher content to a restored student session', async () => {
    navigation.pathname = '/docente';
    render(
      <IdentitySessionProvider client={fakeClient()}>
        <h1>Teacher private view</h1>
      </IdentitySessionProvider>,
    );
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith('/estudiante'),
    );
    expect(screen.queryByText('Teacher private view')).toBeNull();
  });

  it('consumes login and context-switch replacement tokens and redirects by role', async () => {
    navigation.pathname = '/login';
    const teacherMembership = {
      ...membership,
      membershipId: 'membership-2',
      roles: ['TEACHER'],
    };
    const client = fakeClient({
      login: vi.fn(async () => ({
        ...token,
        activeMembership: teacherMembership,
      })),
      refresh: vi.fn(async () => {
        throw new IdentityApiError({
          code: 'TOKEN_INVALID',
          message: 'none',
          status: 401,
        });
      }),
      switchContext: vi.fn(async () => ({
        ...token,
        accessToken: 'replacement-token',
        activeMembership: teacherMembership,
      })),
      me: vi.fn(async () => ({
        ...profile,
        session: { ...profile.session, activeMembership: teacherMembership },
      })),
      memberships: vi.fn(async () => [membership, teacherMembership]),
    });
    render(
      <IdentitySessionProvider client={client}>
        <Probe />
      </IdentitySessionProvider>,
    );
    await screen.findByText('no-session');

    fireEvent.click(screen.getByRole('button', { name: 'login' }));
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith('/docente'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'switch' }));
    await waitFor(() =>
      expect(client.switchContext).toHaveBeenCalledWith(
        'access-token',
        'membership-2',
      ),
    );
  });
});
