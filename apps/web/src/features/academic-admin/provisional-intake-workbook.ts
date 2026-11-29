import { provisionalStudentIntakeLimit } from '@edupay/contracts';
import type { SheetData } from 'read-excel-file/browser';

const normalized = (value: unknown) =>
  typeof value === 'string'
    ? value.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    : '';

export function workbookRoster(rows: SheetData, original: boolean) {
  const headers = original ? ['nombre alumno'] : ['nombres', 'apellidos'];
  const headerIndex = rows.findIndex((row) =>
    headers.every((header) => row.some((cell) => normalized(cell) === header)),
  );
  if (headerIndex < 0)
    throw new Error('El Excel no tiene los encabezados del padrón.');
  const columns = headers.map((header) =>
    rows[headerIndex]!.findIndex((cell) => normalized(cell) === header),
  );
  const students: string[] = [];
  for (const [index, row] of rows.slice(headerIndex + 1).entries()) {
    const values = columns.map((column) => row[column]);
    if (values.every((value) => value == null || value === '')) continue;
    const cellText = values.map((value) =>
      typeof value === 'string' ? value.trim() : '',
    );
    const [name = '', surname = ''] = cellText;
    const terms = name.split(/\s+/);
    const names = original ? terms.slice(2).join(' ') : name;
    const surnames = original ? terms.slice(0, 2).join(' ') : surname;
    if (
      !names ||
      !surnames ||
      [names, surnames].some((value) => /[\t\r\n]/.test(value))
    ) {
      throw new Error(
        `Revisa nombres y apellidos en la fila ${headerIndex + index + 2} del Excel.`,
      );
    }
    students.push(`${names}\t${surnames}`);
  }
  if (!students.length || students.length > provisionalStudentIntakeLimit) {
    throw new Error(
      `El padrón debe tener entre 1 y ${provisionalStudentIntakeLimit} alumnos.`,
    );
  }
  return students.join('\n');
}

export async function readProvisionalIntakeWorkbook(file: File) {
  if (
    !file.name.toLowerCase().endsWith('.xlsx') ||
    file.size > 2 * 1024 * 1024
  ) {
    throw new Error('Selecciona un archivo .xlsx de hasta 2 MB.');
  }
  const { readSheet, SheetNotFoundError } =
    await import('read-excel-file/browser');
  try {
    const roster = workbookRoster(await readSheet(file, 'Padrón'), false);
    return { roster, original: false };
  } catch (error) {
    if (!(error instanceof SheetNotFoundError)) throw error;
  }
  const roster = workbookRoster(await readSheet(file, 'Hoja1'), true);
  return { roster, original: true };
}
