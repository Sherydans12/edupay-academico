'use client';

import {
  provisionalStudentIntakeLimit,
  provisionalStudentRowSchema,
  type ProvisionalStudentIntake,
  type ProvisionalStudentIntakeResult,
} from '@edupay/contracts';
import { Alert, Button, Input, Select, Textarea } from '@edupay/ui';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import type { AcademicApiClient } from '@/api/academic-client';
import { readProvisionalIntakeWorkbook } from './provisional-intake-workbook';
import { errorMessage, type AdminData } from './shared';

export function ProvisionalIntakePanel({
  api,
  courses,
  yearLabel,
  onSaved,
}: {
  api: AcademicApiClient;
  courses: AdminData['courses'];
  yearLabel: string;
  onSaved: () => void;
}) {
  const [courseId, setCourseId] = useState('');
  const [pasted, setPasted] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{
    input: ProvisionalStudentIntake;
    idempotencyKey: string;
  } | null>(null);
  const [result, setResult] = useState<ProvisionalStudentIntakeResult | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const [workbookNotice, setWorkbookNotice] = useState('');
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const course = courses.find((option) => option.id === courseId);

  useEffect(() => {
    if (preview) previewHeading.current?.focus();
  }, [preview]);

  function resetReview() {
    setPreview(null);
    setError('');
    setResult(null);
  }

  function review(event: FormEvent) {
    event.preventDefault();
    if (!course) return;
    const lines = pasted.trimEnd().split(/\r?\n/);
    if (lines.length > provisionalStudentIntakeLimit) {
      setError(
        `Pega hasta ${provisionalStudentIntakeLimit} alumnos por carga.`,
      );
      return;
    }
    const students: ProvisionalStudentIntake['students'] = [];
    for (const [index, line] of lines.entries()) {
      const cells = line.split('\t');
      const parsed = provisionalStudentRowSchema.safeParse({
        firstName: cells[0],
        lastName: cells[1],
      });
      if (cells.length !== 2 || !parsed.success) {
        setError(
          `Revisa la fila ${index + 1}. Copia solo las dos columnas de nombres y apellidos, sin encabezados ni filas vacías.`,
        );
        return;
      }
      students.push(parsed.data);
    }
    setError('');
    setPreview({
      input: { courseId: course.id, students },
      idempotencyKey: crypto.randomUUID(),
    });
  }

  async function importWorkbook(file: File) {
    resetReview();
    setPasted('');
    setWorkbookNotice('');
    setReading(true);
    try {
      const workbook = await readProvisionalIntakeWorkbook(file);
      setPasted(workbook.roster);
      setWorkbookNotice(
        workbook.original
          ? 'Se leyó Hoja1. Revisa la separación propuesta de los dos apellidos antes de confirmar.'
          : 'Se leyó la hoja Padrón. Revisa los alumnos antes de confirmar.',
      );
    } catch (cause) {
      setError(
        cause instanceof Error &&
          /^[A-ZÉÁ]/.test(cause.message) &&
          cause.message.includes('Excel')
          ? cause.message
          : 'No se pudo leer el archivo. Usa el Excel original con Hoja1 o el Excel preparado con la hoja Padrón.',
      );
    } finally {
      setReading(false);
    }
  }

  async function save() {
    if (!preview || saving || !course) return;
    setSaving(true);
    setError('');
    try {
      const saved = await api.importProvisionalStudents(
        preview.input,
        preview.idempotencyKey,
      );
      setPasted('');
      setWorkbookNotice('');
      setPreview(null);
      setResult(saved);
      onSaved();
    } catch (cause) {
      setError(errorMessage(cause).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className="academic-panel academic-stack"
      aria-labelledby="provisional-intake-title"
    >
      <div className="section-heading">
        <div>
          <h2 id="provisional-intake-title">Cargar padrón sin RUN o IPE</h2>
          <p>
            Los alumnos quedarán en Personas. Registra su RUN o IPE desde la
            ficha para enviarlos a BL-002.
          </p>
        </div>
      </div>
      {courses.length ? (
        <form className="academic-form" onSubmit={review}>
          <Select
            id="provisional-intake-course"
            label={`Curso de destino · ${yearLabel}`}
            required
            disabled={saving}
            value={courseId}
            onChange={(event) => {
              setCourseId(event.target.value);
              resetReview();
            }}
          >
            <option value="">Selecciona un curso</option>
            {courses.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </Select>
          <Input
            id="provisional-intake-file"
            label="Importar Excel"
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={saving || reading}
            hint="Puedes usar el padrón preparado o la hoja de alumnos del Excel original."
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void importWorkbook(file);
            }}
          />
          {reading || workbookNotice ? (
            <p role="status">{reading ? 'Leyendo Excel…' : workbookNotice}</p>
          ) : null}
          <Textarea
            id="provisional-intake-roster"
            label="Padrón"
            hint="Copia las columnas Nombres y Apellidos desde Excel, sin los encabezados."
            disabled={saving || reading}
            maxLength={25_000}
            required
            rows={5}
            value={pasted}
            onChange={(event) => {
              setPasted(event.target.value);
              resetReview();
            }}
          />
          {!preview ? (
            <div className="provisioning-actions">
              <Button
                disabled={!course || !pasted.trim() || reading}
                type="submit"
                variant="secondary"
              >
                Revisar padrón
              </Button>
            </div>
          ) : null}
        </form>
      ) : (
        <Alert title="Falta crear el curso de destino" tone="info">
          Crea el curso en {yearLabel} antes de cargar el padrón.
        </Alert>
      )}
      {preview && course ? (
        <div className="academic-stack">
          <h3 ref={previewHeading} tabIndex={-1}>
            {preview.input.students.length} alumnos para {course.label} ·{' '}
            {yearLabel}
          </h3>
          <div className="responsive-table">
            <table>
              <caption className="sr-only">Padrón por incorporar</caption>
              <thead>
                <tr>
                  <th scope="col">Nombres</th>
                  <th scope="col">Apellidos</th>
                </tr>
              </thead>
              <tbody>
                {preview.input.students.map(
                  ({ firstName, lastName }, index) => (
                    <tr key={index}>
                      <td data-label="Nombres">{firstName}</td>
                      <td data-label="Apellidos">{lastName}</td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
          <div className="provisioning-actions">
            <Button loading={saving} onClick={() => void save()}>
              Confirmar incorporación
            </Button>
          </div>
        </div>
      ) : null}
      {error ? (
        <Alert title="Revisa el padrón" tone="error">
          {error}
        </Alert>
      ) : null}
      {result ? (
        <Alert title="Padrón revisado" tone="success">
          Fichas creadas {result.created}. Filas de una carga anterior{' '}
          {result.previouslyImported}.{' '}
          <Link href="/administracion/personas">Ir a Personas</Link>
        </Alert>
      ) : null}
    </section>
  );
}
