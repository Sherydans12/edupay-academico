import { describe, expect, it } from 'vitest';
import { workbookRoster } from './provisional-intake-workbook';

describe('provisional intake workbook', () => {
  it('reads the prepared roster by header even when it has other columns', () => {
    const rows = [
      ['1.º básico 2027'],
      ['Fila en Hoja1', 'Nombres', 'Apellidos', 'Observación'],
      [5, 'Ana María', 'Ejemplo Uno', null],
      [6, 'Mateo', 'Ejemplo Dos', 'Revisar'],
    ];
    expect(workbookRoster(rows, false)).toBe(
      'Ana María\tEjemplo Uno\nMateo\tEjemplo Dos',
    );
  });

  it('separates the original surname-first roster and ignores guardian columns', () => {
    const rows = [
      ['N.º', 'NOMBRE ALUMNO', 'APODERADO'],
      [4, 'Ejemplo Tres Sofía Luz', 'Contacto de prueba'],
    ];
    expect(workbookRoster(rows, true)).toBe('Sofía Luz\tEjemplo Tres');
  });

  it('fails instead of partially importing an incomplete pupil row', () => {
    expect(() =>
      workbookRoster(
        [
          ['Nombres', 'Apellidos'],
          ['Ana', 'Ejemplo'],
          ['Mateo', null],
        ],
        false,
      ),
    ).toThrow('fila 3');
  });
});
