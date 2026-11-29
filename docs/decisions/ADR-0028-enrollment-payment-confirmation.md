# ADR-0028 Confirmación de matrícula por pago

El 27 de noviembre de 2026 el operador confirmó que BL-002 acredita el pago de matrícula. Una anulación posterior abre una revisión en Académico y el acceso sigue habilitado hasta que la Administración resuelva. El corte se aplica a los años configurados por colegio.

Académico conserva la asignación de curso y el acceso. Un nuevo destino sujeto a esta regla queda pendiente aunque BL-002 pueda cobrarle matrícula. La confirmación exige saldo cubierto del cargo de matrícula de ese alumno y año. Los demás cargos y un abono parcial carecen de efecto en la confirmación. Los registros anteriores al corte requieren conciliación explícita antes de cambiar su acceso.

Académico consulta a BL-002 por lotes de IDs canónicos de matrícula, mediante las credenciales S2S del productor, ya restringidas a un colegio. La consulta ofrece el estado vigente del cargo, cubre Webpay y pago manual y permite recuperar el estado tras una interrupción. Una respuesta incompleta o un fallo de transporte deja el estado previo. Las consultas se ordenan por la marca de tiempo de la observación. Ver el [contrato del consumidor](../integration/enrollment-payment-settlement.md).
