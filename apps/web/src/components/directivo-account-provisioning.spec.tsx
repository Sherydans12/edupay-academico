import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { IdentitySessionContext } from '@/auth/session-context';
import type { IdentitySessionContextValue } from '@/auth/session-provider';
import { IdentityApiError } from '@/identity/identity-client';

import {
  DirectivoAccountProvisioning,
  type DirectivoProvisioningActions,
} from './directivo-account-provisioning';

function session(roles: string[]) {
  return {
    status: 'authenticated',
    session: { roles },
  } as unknown as IdentitySessionContextValue;
}

function actions(
  overrides: Partial<DirectivoProvisioningActions> = {},
): DirectivoProvisioningActions {
  return {
    provisionMembership: vi.fn(async (input) => ({
      userId: 'user-directivo',
      membershipId: 'membership-directivo',
      tenantId: 'tenant-1',
      institutionalUsername: input.institutionalUsername,
      ...(input.email ? { email: input.email } : {}),
      status: 'PENDING_ACTIVATION' as const,
      roles: [input.role],
      activation: {
        emailInvitationAvailable: true,
        activationChallengeAvailable: false,
      },
    })),
    inviteMembership: vi.fn(async (membershipId) => ({
      membershipId,
      invitationId: 'invitation-1',
      status: 'PENDING_DELIVERY',
      expiresAt: '2026-12-20T12:00:00Z',
    })),
    createActivationChallenge: vi.fn(),
    ...overrides,
  };
}

function renderFor(roles: string[], identity = actions()) {
  render(
    <IdentitySessionContext.Provider value={session(roles)}>
      <DirectivoAccountProvisioning identityActions={identity} />
    </IdentitySessionContext.Provider>,
  );
  return identity;
}

function fillAndSubmit() {
  fireEvent.click(
    screen.getByRole('button', { name: 'Crear acceso de Dirección' }),
  );
  fireEvent.change(screen.getByLabelText(/Usuario institucional/), {
    target: { value: 'ana.directora' },
  });
  fireEvent.change(screen.getByLabelText(/Correo para invitación/), {
    target: { value: 'Ana@Example.test' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Crear acceso e invitar' }),
  );
}

afterEach(cleanup);

describe('DirectivoAccountProvisioning', () => {
  it('is offered only to a tenant administrator', () => {
    for (const roles of [
      ['TEACHER'],
      ['STAFF'],
      ['DIRECTIVO'],
      ['STUDENT'],
      [],
    ]) {
      renderFor(roles);
      expect(
        screen.queryByRole('button', { name: 'Crear acceso de Dirección' }),
      ).toBeNull();
      cleanup();
    }
    renderFor(['TENANT_ADMIN']);
    expect(
      screen.getByRole('button', { name: 'Crear acceso de Dirección' }),
    ).toBeTruthy();
  });

  it('provisions a DIRECTIVO membership and invites without any academic link', async () => {
    const identity = renderFor(['TENANT_ADMIN']);
    fillAndSubmit();
    expect(await screen.findByText('Invitación solicitada')).toBeTruthy();
    expect(identity.provisionMembership).toHaveBeenCalledWith({
      institutionalUsername: 'ana.directora',
      email: 'ana@example.test',
      role: 'DIRECTIVO',
    });
    expect(identity.inviteMembership).toHaveBeenCalledWith(
      'membership-directivo',
    );
    expect(screen.getByText(/La invitación vence el/)).toBeTruthy();
  });

  it('shows a recoverable error when Identity refuses the account', async () => {
    const provisionMembership = vi.fn(async () => {
      throw new IdentityApiError({
        status: 409,
        code: 'IDENTIFIER_CONFLICT',
        message: 'Ese usuario ya existe.',
        details: [],
        requestId: 'req-1',
      });
    });
    renderFor(['TENANT_ADMIN'], actions({ provisionMembership }));
    fillAndSubmit();
    expect(await screen.findByText('No pudimos crear el acceso')).toBeTruthy();
    // The form stays available to correct the data.
    expect(
      screen.getByRole('button', { name: 'Crear acceso e invitar' }),
    ).toBeTruthy();
  });

  it('keeps the created account and allows retrying only the activation', async () => {
    const inviteMembership = vi
      .fn()
      .mockRejectedValueOnce(new Error('Identity no disponible'))
      .mockResolvedValueOnce({
        membershipId: 'membership-directivo',
        invitationId: 'invitation-2',
        status: 'PENDING_DELIVERY',
        expiresAt: '2026-12-20T12:00:00Z',
      });
    const identity = renderFor(['TENANT_ADMIN'], actions({ inviteMembership }));
    fillAndSubmit();
    expect(
      await screen.findByText('Acceso creado; falta entregar la activación'),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Reintentar activación' }),
    );
    expect(await screen.findByText('Invitación solicitada')).toBeTruthy();
    await waitFor(() => expect(inviteMembership).toHaveBeenCalledTimes(2));
    expect(identity.provisionMembership).toHaveBeenCalledTimes(1);
  });
});
