'use client';

import { Alert, Button } from '@edupay/ui';
import { useState } from 'react';

import { useIdentitySession } from '@/auth/session-provider';
import { AccountShell } from '@/components/account-shell';
import { Icon } from '@/components/icons';
import { getClientEnvironment } from '@/config/environment';

/**
 * Landing page of a DIRECTIVO account in Académico (ADR-0030 §6.A).
 *
 * Académico has no workspace for this role: the executive panel is a separate
 * read-only product. The page only informs and links to it; it never calls an
 * academic endpoint and offers no write action.
 */
export function ExecutivePanelNotice({
  panelUrl,
}: {
  /** Overrides the configured link; used by tests and previews. */
  panelUrl?: string | undefined;
}) {
  const auth = useIdentitySession();
  const [leaving, setLeaving] = useState(false);
  const link =
    panelUrl ?? getClientEnvironment().NEXT_PUBLIC_EXECUTIVE_PANEL_URL;

  async function leave() {
    if (!auth) return;
    setLeaving(true);
    try {
      await auth.logout();
    } finally {
      setLeaving(false);
    }
  }

  return (
    <AccountShell
      description="Tu cuenta tiene el rol de Dirección. Consultas el colegio desde el Panel de Dirección, no desde las pantallas de gestión académica."
      showBackLink={false}
      title="Tu espacio es el Panel de Dirección"
    >
      <div className="executive-notice">
        <Alert title="Esta área de Académico no es tu espacio" tone="info">
          Académico reserva la gestión de alumnos, cursos, docentes y la DIE
          para sus equipos. Tu rol es de solo lectura y no puede modificar
          ningún registro.
        </Alert>

        {link ? (
          <a
            className="button-link button-link--primary"
            href={link}
            rel="noreferrer noopener"
          >
            Abrir el Panel de Dirección
            <Icon name="arrow-up-right" />
          </a>
        ) : (
          <Alert
            title="El enlace al panel aún no está configurado"
            tone="warning"
          >
            Pide a la administración del colegio la dirección del Panel de
            Dirección. Mientras tanto, esta cuenta no tiene otra pantalla
            disponible en Académico.
          </Alert>
        )}

        <Button
          loading={leaving}
          onClick={() => void leave()}
          variant="secondary"
        >
          Cerrar sesión
        </Button>
      </div>
    </AccountShell>
  );
}
