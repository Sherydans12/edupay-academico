'use client';

import { Card } from '@edupay/ui';

import { useIdentitySession } from '@/auth/session-provider';
import { AppShell } from '@/components/app-shell';
import { PageHeading } from '@/components/page-primitives';

export default function AcademicAdminProfilePage() {
  const session = useIdentitySession()?.session;
  if (!session) return null;

  return (
    <AppShell dataMode="real" session={session}>
      <PageHeading
        description="Consulta la institución y el rol de tu cuenta."
        title="Mi perfil"
      />
      <Card className="academic-stack">
        <h2>{session.displayName}</h2>
        <dl className="academic-stack">
          <div>
            <dt>Institución</dt>
            <dd>{session.tenantDisplayName}</dd>
          </div>
          <div>
            <dt>Rol</dt>
            <dd>{session.roleLabel}</dd>
          </div>
        </dl>
      </Card>
    </AppShell>
  );
}
