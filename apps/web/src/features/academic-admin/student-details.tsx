'use client';

import {
  canonicalStudentNationalId,
  STUDENT_NATIONAL_ID_EXISTS,
  studentNationalIdLookupSchema,
  type StudentDetails,
  type StudentNationalIdType,
} from '@edupay/contracts';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  Input,
  Select,
  Skeleton,
} from '@edupay/ui';
import { useEffect, useState, type FormEvent } from 'react';

import {
  AcademicApiError,
  type AcademicApiClient,
} from '@/api/academic-client';

import {
  errorMessage,
  recordOriginLabel,
  statusLabel,
  type AdminData,
} from './shared';

export type StudentDialogMode = 'view' | 'edit' | 'identify';

function identifierLabel(type: StudentNationalIdType | null): string {
  if (type === 'RUN') return 'RUT (RUN)';
  return type ?? 'RUT o IPE';
}

function identifierValue(student: StudentDetails): string {
  if (!student.nationalId) return 'Sin registrar';
  if (student.nationalIdType !== 'RUN') return student.nationalId;
  const body = student.nationalId.slice(0, -1);
  return `${body.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${student.nationalId.slice(-1)}`;
}

export function StudentDetailsDialog({
  api,
  selected,
  initialMode,
  yearLabel,
  onClose,
  onSaved,
}: {
  api: AcademicApiClient;
  selected: AdminData['students'][number];
  initialMode: StudentDialogMode;
  yearLabel?: string | undefined;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [student, setStudent] = useState<StudentDetails | null>(null);
  const [mode, setMode] = useState(initialMode);
  const [loadError, setLoadError] = useState('');
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<'profile' | 'identification' | null>(
    null,
  );

  useEffect(() => {
    let current = true;
    void api
      .getStudentDetails(selected.id)
      .then((record) => {
        if (current) setStudent(record);
      })
      .catch((error: unknown) => {
        if (current) setLoadError(errorMessage(error).message);
      });
    return () => {
      current = false;
    };
  }, [api, retry, selected.id]);

  function saved(record: StudentDetails, change: 'profile' | 'identification') {
    setStudent(record);
    setNotice(change);
    setMode('view');
    onSaved();
  }

  const displayed = student ?? selected;
  const canEdit =
    student && (student.source !== 'EDUPAY' || !student.identityUserId);

  return (
    <Dialog
      description={`${displayed.firstName} ${displayed.lastName}`}
      dismissDisabled={saving}
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
      open
      title="Ficha del alumno"
    >
      {loadError ? (
        <Alert
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setLoadError('');
                setRetry((value) => value + 1);
              }}
            >
              Reintentar
            </Button>
          }
          title="No pudimos cargar la ficha"
          tone="error"
        >
          {loadError}
        </Alert>
      ) : !student ? (
        <div
          aria-busy="true"
          aria-label="Cargando ficha"
          className="academic-loading"
        >
          <Skeleton />
          <Skeleton />
        </div>
      ) : mode === 'edit' && canEdit ? (
        <StudentDetailsEditor
          api={api}
          student={student}
          saving={saving}
          setSaving={setSaving}
          onCancel={() => setMode('view')}
          onSaved={(record) => saved(record, 'profile')}
        />
      ) : mode === 'identify' && student.identificationPending ? (
        <StudentIdentifierEditor
          api={api}
          student={student}
          saving={saving}
          setSaving={setSaving}
          onCancel={() => setMode('view')}
          onSaved={(record) => saved(record, 'identification')}
        />
      ) : (
        <div className="student-details">
          {notice ? (
            <Alert
              title={
                notice === 'profile'
                  ? 'Cambios guardados'
                  : 'Identificación registrada'
              }
              tone="success"
            >
              {notice === 'profile'
                ? 'La ficha de Académico está actualizada.'
                : 'Revisa su incorporación en BL-002 para vincular a los apoderados.'}
            </Alert>
          ) : null}
          <dl className="student-details__fields">
            <div>
              <dt>{identifierLabel(student.nationalIdType)}</dt>
              <dd>{identifierValue(student)}</dd>
            </div>
            <div>
              <dt>Estado</dt>
              <dd>
                <Badge
                  tone={student.status === 'ACTIVE' ? 'success' : 'neutral'}
                >
                  {statusLabel(student.status)}
                </Badge>
              </dd>
            </div>
            <div>
              <dt>Correo electrónico</dt>
              <dd>{student.email ?? 'Sin correo registrado'}</dd>
            </div>
            <div>
              <dt>Acceso a la plataforma</dt>
              <dd>
                {student.identityUserId
                  ? 'Cuenta vinculada'
                  : 'Sin cuenta vinculada'}
              </dd>
            </div>
            {yearLabel ? (
              <div>
                <dt>Curso {yearLabel}</dt>
                <dd>
                  {selected.yearEnrollment?.courseLabel ??
                    (selected.yearEnrollment === null
                      ? 'Sin matrícula activa'
                      : 'Curso sin confirmar')}
                </dd>
              </div>
            ) : null}
            <div>
              <dt>Origen de la ficha</dt>
              <dd>{recordOriginLabel(student)}</dd>
            </div>
          </dl>
          {student.identificationPending ? (
            <Alert title="Identificación pendiente" tone="info">
              Registra el RUN o IPE para que la matrícula se pueda enviar a
              BL-002.
            </Alert>
          ) : null}
          <div className="provisioning-actions student-details__actions">
            {canEdit ? (
              <Button
                variant={
                  student.identificationPending ? 'secondary' : 'primary'
                }
                onClick={() => setMode('edit')}
              >
                Editar datos
              </Button>
            ) : null}
            {student.identificationPending ? (
              <Button onClick={() => setMode('identify')}>
                Registrar RUN o IPE
              </Button>
            ) : (
              <a
                className="student-details__payments"
                href="https://edupay.baselogic.cl/alumnos/por-incorporar"
                rel="noreferrer"
                target="_blank"
              >
                Nuevos desde Académico en BL-002
              </a>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

type StudentEditorProps = {
  api: AcademicApiClient;
  student: StudentDetails;
  saving: boolean;
  setSaving: (saving: boolean) => void;
  onCancel: () => void;
  onSaved: (student: StudentDetails) => void;
};

function StudentDetailsEditor({
  api,
  student,
  saving,
  setSaving,
  onCancel,
  onSaved,
}: StudentEditorProps) {
  const [firstName, setFirstName] = useState(student.firstName);
  const [lastName, setLastName] = useState(student.lastName);
  const [email, setEmail] = useState(student.email ?? '');
  const [error, setError] = useState('');
  const namesManaged = student.source === 'EDUPAY';
  const emailManaged = Boolean(student.identityUserId);
  const names = firstName.trim();
  const surnames = lastName.trim();
  const contact = email.trim() || null;
  const changes = {
    ...(!namesManaged && names !== student.firstName
      ? { firstName: names }
      : {}),
    ...(!namesManaged && surnames !== student.lastName
      ? { lastName: surnames }
      : {}),
    ...(!emailManaged && contact !== student.email ? { email: contact } : {}),
  };
  const canSave = names && surnames && Object.keys(changes).length > 0;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || !canSave) return;
    setError('');
    setSaving(true);
    try {
      const updated = await api.updateStudent(student.id, changes);
      onSaved({ ...student, ...updated });
    } catch (cause) {
      setError(errorMessage(cause).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="academic-form" onSubmit={save}>
      <h3>Editar alumno</h3>
      {namesManaged || emailManaged ? (
        <p className="table-muted">
          {namesManaged
            ? 'Los nombres de esta ficha se gestionan en BL-002. '
            : ''}
          {emailManaged
            ? 'El correo de la cuenta vinculada se gestiona en Identity.'
            : ''}
        </p>
      ) : null}
      <Input
        id="edit-student-firstname"
        label="Nombres"
        required
        value={firstName}
        disabled={saving || namesManaged}
        onChange={(event) => setFirstName(event.target.value)}
      />
      <Input
        id="edit-student-lastname"
        label="Apellidos"
        required
        value={lastName}
        disabled={saving || namesManaged}
        onChange={(event) => setLastName(event.target.value)}
      />
      <Input
        id="edit-student-email"
        label="Correo electrónico"
        type="email"
        value={email}
        disabled={saving || emailManaged}
        onChange={(event) => setEmail(event.target.value)}
      />
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="provisioning-actions">
        <Button variant="secondary" disabled={saving} onClick={onCancel}>
          Cancelar
        </Button>
        <Button loading={saving} type="submit" disabled={!canSave}>
          Guardar cambios
        </Button>
      </div>
    </form>
  );
}

function StudentIdentifierEditor({
  api,
  student,
  saving,
  setSaving,
  onCancel,
  onSaved,
}: StudentEditorProps) {
  const [nationalIdType, setNationalIdType] =
    useState<StudentNationalIdType>('RUN');
  const [nationalId, setNationalId] = useState('');
  const [error, setError] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const parsed = studentNationalIdLookupSchema.safeParse({
      nationalIdType,
      nationalId,
    });
    if (!parsed.success) {
      setError(
        nationalIdType === 'RUN'
          ? 'Revisa el RUT y su dígito verificador.'
          : 'Revisa el IPE. Ingresa solo letras y números.',
      );
      return;
    }
    setError('');
    setSaving(true);
    try {
      const updated = await api.completeStudentIdentification(
        student.id,
        parsed.data,
      );
      onSaved({
        ...student,
        ...updated,
        identificationPending: false,
        nationalId: canonicalStudentNationalId(nationalIdType, nationalId),
        nationalIdType,
      });
    } catch (cause) {
      setError(
        cause instanceof AcademicApiError &&
          cause.code === STUDENT_NATIONAL_ID_EXISTS
          ? 'Ese identificador ya pertenece a otra ficha del colegio. Revisa ambas fichas antes de continuar.'
          : errorMessage(cause).message,
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="academic-form" onSubmit={save}>
      <h3>Registrar RUN o IPE</h3>
      <Select
        id="student-identification-kind"
        label="Tipo de identificación"
        value={nationalIdType}
        disabled={saving}
        onChange={(event) => {
          setNationalIdType(event.target.value === 'IPE' ? 'IPE' : 'RUN');
          setNationalId('');
          setError('');
        }}
      >
        <option value="RUN">RUT (RUN)</option>
        <option value="IPE">IPE</option>
      </Select>
      <Input
        id="student-identification-value"
        label={identifierLabel(nationalIdType)}
        value={nationalId}
        autoComplete="off"
        spellCheck={false}
        maxLength={32}
        required
        disabled={saving}
        onChange={(event) => {
          setNationalId(event.target.value);
          setError('');
        }}
      />
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="provisioning-actions">
        <Button variant="secondary" disabled={saving} onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="submit" loading={saving}>
          Guardar identificación
        </Button>
      </div>
    </form>
  );
}
