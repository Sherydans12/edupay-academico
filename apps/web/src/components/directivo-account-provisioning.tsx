'use client';

import { Alert, Button, Dialog, Input } from '@edupay/ui';
import { useMemo, useState } from 'react';

import {
  useIdentitySession,
  type IdentitySessionContextValue,
} from '@/auth/session-provider';
import {
  identityErrorMessage,
  type ActivationChallenge,
  type InvitationState,
  type ProvisionedMembership,
} from '@/identity/identity-client';

export type DirectivoProvisioningActions = Pick<
  IdentitySessionContextValue,
  'provisionMembership' | 'inviteMembership' | 'createActivationChallenge'
>;

type Phase = 'form' | 'provisioning' | 'activation' | 'complete';

/**
 * Creates a DIRECTIVO access (ADR-0030 §6.B). Only a tenant administrator
 * sees it. The role has no Student or Teacher record, so there is no academic
 * link step: the account only exists in Identity and Académico stores nothing.
 */
export function DirectivoAccountProvisioning({
  identityActions,
}: {
  identityActions?: DirectivoProvisioningActions | undefined;
}) {
  const sessionIdentity = useIdentitySession();
  const identity = identityActions ?? sessionIdentity ?? undefined;
  const isTenantAdmin = Boolean(
    sessionIdentity?.session?.roles.includes('TENANT_ADMIN'),
  );
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [provisioned, setProvisioned] = useState<ProvisionedMembership | null>(
    null,
  );
  const [invitation, setInvitation] = useState<InvitationState | null>(null);
  const [challenge, setChallenge] = useState<ActivationChallenge | null>(null);
  const [phase, setPhase] = useState<Phase>('form');
  const [error, setError] = useState('');
  const expiry = useMemo(() => {
    const value = invitation?.expiresAt ?? challenge?.expiresAt;
    return value
      ? new Intl.DateTimeFormat('es-CL', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date(value))
      : '';
  }, [challenge?.expiresAt, invitation?.expiresAt]);

  // The server remains the authority; this only avoids offering the action to
  // roles that cannot use it.
  if (!isTenantAdmin) return null;

  function reset() {
    setUsername('');
    setEmail('');
    setProvisioned(null);
    setInvitation(null);
    setChallenge(null);
    setError('');
    setPhase('form');
  }

  function closeDialog() {
    reset();
    setOpen(false);
  }

  async function activate(created: ProvisionedMembership) {
    if (!identity) return;
    setPhase('activation');
    setError('');
    try {
      if (created.activation.emailInvitationAvailable) {
        setInvitation(await identity.inviteMembership(created.membershipId));
      } else if (created.activation.activationChallengeAvailable) {
        setChallenge(
          await identity.createActivationChallenge(created.membershipId),
        );
      }
    } catch (nextError) {
      setError(identityErrorMessage(nextError));
    }
    setPhase('complete');
  }

  async function provision() {
    if (!identity) return;
    const normalizedEmail = email.trim().toLowerCase();
    setPhase('provisioning');
    setError('');
    try {
      const created = await identity.provisionMembership({
        institutionalUsername: username.trim(),
        email: normalizedEmail,
        role: 'DIRECTIVO',
      });
      setProvisioned(created);
      await activate(created);
    } catch (nextError) {
      setError(identityErrorMessage(nextError));
      setPhase('form');
    }
  }

  const canSubmit = Boolean(username.trim() && email.trim());

  return (
    <>
      <div className="directivo-access">
        <div>
          <h3>Acceso de Dirección</h3>
          <p>
            Crea una cuenta de solo lectura para quien dirige o administra el
            colegio. No necesita ficha de alumno ni de profesor.
          </p>
        </div>
        <Button
          disabled={!identity}
          onClick={() => setOpen(true)}
          size="sm"
          variant="secondary"
        >
          Crear acceso de Dirección
        </Button>
      </div>
      <Dialog
        description="Identity creará una membresía DIRECTIVO. La persona elegirá su contraseña al activar la cuenta."
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (!nextOpen) reset();
        }}
        open={open}
        title="Crear acceso de Dirección"
      >
        <div className="provisioning-dialog">
          {error ? (
            <Alert
              title={
                provisioned
                  ? 'Acceso creado; falta entregar la activación'
                  : 'No pudimos crear el acceso'
              }
              tone={provisioned ? 'warning' : 'error'}
            >
              {error}
            </Alert>
          ) : null}

          {phase === 'form' || phase === 'provisioning' ? (
            <>
              <Input
                autoCapitalize="none"
                id="directivo-access-username"
                label="Usuario institucional"
                maxLength={128}
                onChange={(event) => setUsername(event.target.value)}
                required
                value={username}
              />
              <Input
                hint="Recibirá la invitación oficial de Identity para elegir su contraseña."
                id="directivo-access-email"
                label="Correo para invitación"
                maxLength={320}
                onChange={(event) => setEmail(event.target.value)}
                required
                type="email"
                value={email}
              />
              <p className="provisioning-note">
                Este rol solo consulta información. No puede crear ni modificar
                alumnos, cursos, matrículas ni cuentas.
              </p>
              <div className="provisioning-actions">
                <Button onClick={closeDialog} variant="secondary">
                  Cancelar
                </Button>
                <Button
                  disabled={!canSubmit}
                  loading={phase === 'provisioning'}
                  onClick={() => void provision()}
                >
                  Crear acceso e invitar
                </Button>
              </div>
            </>
          ) : null}

          {phase === 'activation' ? (
            <p aria-live="polite" className="provisioning-progress">
              Identity creó la membresía. Preparando el método de activación…
            </p>
          ) : null}

          {phase === 'complete' && invitation ? (
            <div className="provisioning-complete">
              <Alert title="Invitación solicitada" tone="success">
                Identity registró la entrega del correo. No se expuso ningún
                token de invitación.
              </Alert>
              <p>La invitación vence el {expiry}.</p>
              <Button onClick={closeDialog}>Terminar</Button>
            </div>
          ) : null}

          {phase === 'complete' && challenge ? (
            <div className="provisioning-complete">
              <Alert title="Código de activación creado" tone="warning">
                Muéstralo solo a la persona indicada mediante un canal
                institucional seguro. No podrá recuperarse después de cerrar
                este diálogo.
              </Alert>
              <div className="activation-secret">
                <span>Usuario institucional</span>
                <strong>{challenge.username}</strong>
                <span>Código de un solo uso</span>
                <code>{challenge.activationCode}</code>
              </div>
              <p>
                Vence el {expiry}. Debe usarlo en{' '}
                <strong>/activate-code</strong> con una contraseña elegida por
                la persona.
              </p>
              <Button onClick={closeDialog}>
                Ya lo entregué de forma segura
              </Button>
            </div>
          ) : null}

          {phase === 'complete' && !invitation && !challenge && provisioned ? (
            <div className="provisioning-complete">
              <p>
                La cuenta ya existe en Identity. Reintenta generar el método de
                activación sin volver a crearla.
              </p>
              <div className="provisioning-actions">
                <Button onClick={closeDialog} variant="secondary">
                  Cerrar
                </Button>
                <Button onClick={() => void activate(provisioned)}>
                  Reintentar activación
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </Dialog>
    </>
  );
}
