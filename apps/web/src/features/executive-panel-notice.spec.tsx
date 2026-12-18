import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { IdentitySessionContext } from '@/auth/session-context';
import type { IdentitySessionContextValue } from '@/auth/session-provider';

import { ExecutivePanelNotice } from './executive-panel-notice';

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: unknown; href: string }) => (
    <a href={href}>{children as never}</a>
  ),
}));

function context(logout = vi.fn(async () => undefined)) {
  return {
    status: 'authenticated',
    logout,
  } as unknown as IdentitySessionContextValue;
}

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('ExecutivePanelNotice', () => {
  it('explains the role and links to the configured executive panel', () => {
    render(
      <IdentitySessionContext.Provider value={context()}>
        <ExecutivePanelNotice panelUrl="https://direccion.example.test" />
      </IdentitySessionContext.Provider>,
    );
    expect(
      screen.getByRole('heading', {
        name: 'Tu espacio es el Panel de Dirección',
      }),
    ).toBeTruthy();
    const link = screen.getByRole('link', {
      name: /Abrir el Panel de Dirección/,
    });
    expect(link.getAttribute('href')).toBe('https://direccion.example.test');
    expect(screen.getByText(/solo lectura/)).toBeTruthy();
  });

  it('says the link is not configured instead of failing', () => {
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'http://localhost:3001/api/v1');
    vi.stubEnv('NEXT_PUBLIC_IDENTITY_BASE_URL', 'http://localhost:3000');
    vi.stubEnv('NEXT_PUBLIC_EXECUTIVE_PANEL_URL', '');
    render(
      <IdentitySessionContext.Provider value={context()}>
        <ExecutivePanelNotice />
      </IdentitySessionContext.Provider>,
    );
    expect(
      screen.getByText('El enlace al panel aún no está configurado'),
    ).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Abrir el Panel/ })).toBeNull();
  });

  it('lets the person sign out and offers no academic action', () => {
    const logout = vi.fn(async () => undefined);
    render(
      <IdentitySessionContext.Provider value={context(logout)}>
        <ExecutivePanelNotice panelUrl="https://direccion.example.test" />
      </IdentitySessionContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    expect(logout).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole('link', { name: /alumnos|cursos|DIE/i }),
    ).toBeNull();
  });
});
