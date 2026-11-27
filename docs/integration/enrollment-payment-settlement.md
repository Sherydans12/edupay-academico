# Estado del cobro de matrícula en BL-002

`POST /api/integrations/academic-financial-projection/enrollment-payment-status` consulta hasta 100 IDs canónicos de matrícula. Usa los encabezados de autenticación del productor financiero. El request lleva `{ enrollmentIds: string[] }`. La credencial y el mapping canónico determinan el tenant. El JSON devuelve `{ data: { observedAt, items: [{ enrollmentId, state }] } }` con una fila por matrícula encontrada.

`PAID` significa que el cargo vigente identificado como matrícula está pagado por completo. `DUE` significa que el cargo identificado sigue pendiente, tuvo un abono o fue cancelado. `UNKNOWN` indica que aún falta un cargo identificado o que existen varios cargos vigentes para revisar. La ausencia de una fila indica que el ID canónico no está vinculado en BL-002. `observedAt` es la hora UTC de la observación de la base.

BL-002 marca el tipo de cargo al emitirlo por el flujo de matrícula. Los cargos históricos de concepto libre necesitan conciliación explícita. El contrato omite importes, nombres y datos del apoderado.

## Habilitación

Aplica las migraciones de BL-002 y Académico en sus bases respectivas. Publica BL BACK antes de habilitar la consulta en Académico. El API de Académico usa `ACADEMIC_ENROLLMENT_PAYMENT_SCOPES` con pares `UUID-colegio/UUID-año` separados por coma. Conserva las credenciales del productor asociadas al colegio, la publicación financiera y el modo escritura de BL-002. Con la variable vacía, los nuevos registros siguen la política vigente.

Antes de habilitar un año, inventaría las matrículas y cobros existentes en ese año. Los registros anteriores conservan su estado y requieren conciliación explícita. La primera emisión posterior al corte debe usar el panel por año para identificar el tipo de cargo. El API consulta cada 30 segundos en lotes de 100 mientras el alcance siga configurado. Mantén la configuración durante la operación de un padrón sujeto a pago.

Al validar en un entorno aislado, un cargo pendiente debe bloquear acceso académico y su pago debe desbloquearlo si el año y el curso lo permiten. Una anulación debe crear una revisión visible y conservar el acceso. Prueba también que el padrón y los cargos del año anterior sigan operativos.
