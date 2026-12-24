# Conciliación del RUN desde Pagos (ADR-0024 punto 5.2)

Carga única en Académico del RUN que Pagos (BL-002) tiene de los alumnos que
vinculó con Académico. Sirve para que la admisión detecte a un alumno que ya
existe (ADR-0024 punto 3) en vez de crear otra ficha. Cada escritura en
producción requiere autorización específica.

Estado al 2026-11-20: **preparado, no ejecutado.**

## Reglas

- La entrada sale de la base de Pagos y tiene, por alumno vinculado:
  `canonicalStudentId` (id de Académico), `integrationId` (referencia legada)
  y RUT, separados por tabulador.
- El archivo se crea con `umask 077` en `/root`, entra al comando por stdin y
  se elimina con `shred -u` al terminar. Nunca va a Git, logs, capturas ni
  tickets.
- El comando no imprime ni audita ningún RUN. El reporte lista ids de
  Académico y un resultado por fila.
- Por defecto solo ensaya. Aplica con `--apply --expect-updates <n>`, donde
  `<n>` es la cantidad `READY` del ensayo. Si cambió, no aplica nada; con
  líneas mal formadas tampoco.
- Por cada alumno actualizado se reproyectan sus matrículas activas: Pagos
  recibe el mismo RUN que ya tiene. Su escritor nunca cambia un RUT.

## Resultados por fila

| Resultado              | Significado                                                              | Qué hacer                            |
| ---------------------- | ------------------------------------------------------------------------ | ------------------------------------ |
| `READY`                | Se cargará el RUN                                                        | —                                    |
| `ALREADY_SET`          | La ficha ya tiene ese RUN                                                | —                                    |
| `INVALID_RUN`          | El RUT de Pagos no tiene un dígito verificador válido                    | Revisar el RUT en Pagos              |
| `DUPLICATE_IN_INPUT`   | El mismo RUN aparece en más de un alumno de Pagos, o un alumno se repite | Revisar en Pagos cuál es el correcto |
| `STUDENT_NOT_FOUND`    | El id no existe en el tenant de Académico                                | Revisar el vínculo en Pagos          |
| `REFERENCE_MISMATCH`   | La referencia legada no coincide con la de la ficha                      | Revisar el vínculo; no se aplica     |
| `CONFLICTING_EXISTING` | La ficha ya tiene otro RUN/IPE                                           | Revisar cuál es el correcto          |
| `TAKEN_BY_OTHER`       | Otra ficha de Académico ya usa ese RUN (posible duplicado)               | Revisar ambas fichas en Personas     |

Las filas en conflicto quedan sin RUN en Académico. Hoy Académico no permite
editar el RUN de una ficha existente, así que su corrección es un trabajo
aparte; mientras tanto, esas fichas se comportan como hasta ahora.

## Pasos

1. **Gate (solo lectura):** conteos de alumnos con y sin RUN en Académico y
   de alumnos vinculados en Pagos.
2. **Recovery point de Académico:** `edupay-backup.service`, checksums, R2 y
   restauración aislada (como en el
   [traspaso de autoridad](edupay-authority-transfer.md)).
3. **Extracción** en Coolify → Terminal → localhost, sin mostrar valores.
   Reemplaza `<postgres-pagos>` y `<tenant-pagos>` por los valores vigentes:

   ```bash
   umask 077; F=$(mktemp /root/run-reconciliation.XXXXXX)
   docker exec -i <postgres-pagos> sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -F "$(printf "\t")" -c "select \"canonicalStudentId\", coalesce(\"integrationId\"::text, ''), rut from students where \"tenantId\" = '"'"'<tenant-pagos>'"'"' and \"canonicalStudentId\" is not null and \"deletedAt\" is null"' > "$F"
   wc -l < "$F"
   ```

4. **Ensayo** en el contenedor del API:

   ```bash
   docker exec -i <api> node dist/national-id-reconciliation/national-id-reconciliation-main.js \
     --tenant-id <uuid-canónico> < "$F"
   ```

5. **Aplicación** con autorización, usando la cantidad `READY` del ensayo:

   ```bash
   docker exec -i <api> node dist/national-id-reconciliation/national-id-reconciliation-main.js \
     --tenant-id <uuid-canónico> --apply --expect-updates <n> < "$F"
   shred -u "$F"; unset F
   ```

6. **Verificación:**
   - en Académico, alumnos con RUN y outbox drenado;
   - en Pagos, eventos consumidos sin cuarentena y sin cambios de RUT, cuotas
     ni pagos.

## Reversa

Restaurar el recovery point del paso 2, lo que descarta los cambios
posteriores en Académico. Para una ficha puntual, se corrige el RUN en
Académico.
