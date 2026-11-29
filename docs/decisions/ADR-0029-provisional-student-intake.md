# ADR-0029 · Incorporación provisional de alumnos

El administrador del colegio autorizó el 28 de noviembre de 2026 la preparación de 1.º básico 2027 en Académico con nombres y apellidos mientras recopila los RUN o IPE. Este flujo acota el requisito de identificación de [ADR-0024](ADR-0024-academic-admission-and-student-identifier-proposal.md) a la incorporación regular y al envío a BL-002.

- Admin pega un padrón, revisa las filas y confirma el curso. Cada fila nueva crea una ficha y su inscripción académica en una sola transacción. La ficha queda visible en Personas con identificación pendiente.
- Cada curso conserva una huella por fila importada para proteger contra reenvíos. Los nombres sirven para detectar posibles duplicados durante la carga. La identidad se determina por RUN o IPE y se mantiene única por colegio.
- Mientras la identificación esté pendiente, se excluyen la inscripción de los eventos, las instantáneas y las consultas de pago a BL-002. El enlace de acceso a Académico requiere completar la identificación.
- Admin registra el RUN o IPE en Académico. La misma transacción deja disponible una proyección de las inscripciones vigentes mediante el contrato existente. El dato personal no forma parte de la respuesta, la auditoría ni las URL.
- La inscripción provisional parte con pago pendiente. En BL-002, el administrador procesa los alumnos nuevos desde Académico y vincula sus apoderados. La confirmación de matrícula requiere el pago en BL-002 y que el año esté habilitado para conciliación según [ADR-0028](ADR-0028-enrollment-payment-confirmation.md).

La activación productiva requiere el despliegue coordinado previsto para la confirmación por pago y la aplicación de la migración de Académico. El padrón real se carga desde Admin.
