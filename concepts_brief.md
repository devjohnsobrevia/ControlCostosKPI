# Sistema de KPI Trimestral para Operarios de Producción Directa

* **Author:** Operaciones - Neumann S.A (por confirmar nombre de autor)
* **Date:** 2026-11-24

## Overview

Aplicación web en Google Apps Script (GAS) para calcular el KPI trimestral de los operarios de producción directa (excluyendo supervisores y guardias según `700_TRABAJADOR` con `ORDEN_APP = ACTIVO`). Su propósito es doble: determinar el puntaje base para el pago de bonos trimestrales y detectar brechas de capacitación por proceso y tipo de falla.

La solución consolida cuatro fuentes existentes en Google Sheets cruzadas por RUT sin guion:
1. **Productividad (`410_PROCESO` -> `402_DETALLE_OT_HH` y `412_COMPONENTES`)**: Horas reales prorrateadas cuando existen intervalos solapados, descontando horas de reproceso (`MOTIVO_REPROCESO`), y ajustadas mediante una nueva columna `FACTOR_COMPLEJIDAD` en `412_COMPONENTES`.
2. **Calidad (`410_PROCESO` -> `450_CHECKLIST_CALIDAD` y `451_FALLAS_CALIDAD`)**: Desviaciones (`NO APROBADO`) acotadas al `PROCESO` de cada `ID_FALLA` y ponderadas por la participación de HH del operario en ese proceso dentro de la `ID_OT`.
3. **Evaluación de Desempeño (`800_EQUIPOS` -> `850_EVALUACION_DESEMPEÑO` y `851_DET_EV_DESEMP`)**: Nota global (escala 1 a 7) y detalle de 10 preguntas para diagnóstico técnico.
4. **Asistencia y Puntualidad (`700_TRABAJADOR` -> `710_SOLICITUD_PERMISO`)**: Penalización jerárquica (`Falla > Atraso > Permiso sin goce de sueldo`; `A CUENTA VACACIONES` con penalización 0).

Todas las ponderaciones, penalizaciones y tramos de bono se gobiernan desde una tabla de configuración editable (`00_CONFIG_KPI`).

---

## Analysis

### 1. Arquitectura, Gestión del ETL e Inmutabilidad de Cierres
* **Cómo se gestiona el ETL en Google Apps Script**:
  1. **Libro Consolidador / Caché (`900_KPI_OPERACIONES`)**: Se crea un cuarto Google Sheet dedicado que actúa como base de datos intermedia y contiene: la tabla editable `00_CONFIG_KPI`, las tablas consolidadas limpias (`01_RESUMEN_TRIMESTRAL`, `02_DETALLE_OT_PRODUC`, `03_DETALLE_CALIDAD`, `04_ANOMALIAS`) y el historial congelado (`99_CIERRES_TRIMESTRALES`).
  2. **Extracción y Transformación (`ETL.gs`)**: Un script ejecutado por un **Trigger diario automático** (ej. 06:00 AM) y también mediante un botón **"Sincronizar ahora"** en la Web App lee en bloque (`getValues()`) los tres libros fuente (`410_PROCESO`, `800_EQUIPOS`, `700_TRABAJADOR`), aplica la limpieza de RUT y espacios, ejecuta el prorrateo *sweep-line* de horas solapadas, cruza fallas por `PROCESO` y escribe los resultados ya calculados en el libro consolidador.
  3. **Consumo rápido en la Web App**: La Web App solo lee el libro consolidador (tablas pequeñas ya agregadas), respondiendo en 1–2 segundos sin riesgo de *timeout*.
* **Inmutabilidad de cierres trimestrales**: Si un administrador edita los pesos en `00_CONFIG_KPI`, los trimestres ya pagados no cambian retroactivamente. Al ejecutar **"Cerrar Trimestre"** desde la Web App, se guarda un *snapshot* en `99_CIERRES_TRIMESTRALES` con los puntajes finales y una copia exacta de los parámetros vigentes en ese momento.

### 2. Limpieza de Datos, Reglas de Cálculo y Casos Borde
* **Normalización de llaves y catálogos**:
  * Estandarizar todos los RUT (`RUT_TRABAJADOR`, `ID_MAESTRO`, `ID_EVALUADO`, `TRABAJADOR`) aplicando limpieza de espacios, puntos y guiones.
  * En `412_COMPONENTES` existen categorías con espacios iniciales (ej. `" TECHO"`). Los cruces deben realizarse siempre por `ID_COMPONENTE` normalizado y no por texto libre.
* **Prorrateo de horas solapadas (`402_DETALLE_OT_HH`)**:
  * Agrupar por `ID_MAESTRO` y `FECHA_HH` usando un algoritmo de barrido de intervalos (*sweep-line*): si un operario registra `k` OTs simultáneas en un subintervalo horario, cada OT recibe `duración / k`.
  * Deben definirse reglas de excepción para registros sin `HORA_FIN`, turnos que cruzan medianoche (`HORA_FIN < HORA_INICIO`) o diferencias entre `CANT_HORAS` y `HORA_FIN - HORA_INICIO`.
* **Separación estricta Productividad vs. Calidad (sin doble castigo)**:
  * **Calidad**: Se mide **exclusivamente con `450_CHECKLIST_CALIDAD`** (cruzando `DESVIACIÓN E1/E2/E3` con `451_FALLAS_CALIDAD.ID_FALLA` para acotar al `PROCESO` y repartir por participación de HH en ese `PROCESO` dentro de la `ID_OT`).
  * **Productividad**: Las HH de `402_DETALLE_OT_HH` (incluyendo las marcadas en `MOTIVO_REPROCESO`) se usan únicamente para medir productividad y eficiencia por componente (`FACTOR_COMPLEJIDAD`), evitando penalizar dos veces el mismo evento.
  * **Caso borde**: Si una OT tiene una falla en un `PROCESO` sin HH imputadas en `402_DETALLE_OT_HH`, no se debe dividir por cero; el evento debe ir al log de anomalías (`04_ANOMALIAS`) para revisión del supervisor.
* **Evaluación de desempeño obligatoria**:
  * Todos los operarios activos de producción directa deben ser evaluados en el trimestre (`850_EVALUACION_DESEMPEÑO`). Si algún operario activo no tiene evaluación registrada en el período, el monitor de anomalías bloquea o alerta antes del cierre trimestral para que el supervisor regularice la evaluación pendiente.
* **Permisos entre trimestres y diccionario de motivos (`710_SOLICITUD_PERMISO`)**:
  * Prorratear días/horas cuando `FECHA_INICIO` y `FECHA_FIN` cruzan de un trimestre a otro.
  * Mapear la columna `MOTIVO` mediante una tabla de equivalencias editable para absorber variaciones de escritura.

### 3. Riesgos de Comportamiento ("Efecto Cobra") y Equidad
* **Sesgo del prorrateo de fallas por HH**: Si una falla de proceso se reparte proporcionalmente a las HH invertidas en esa OT, un operario lento o un maestro que dedicó más tiempo absorbe mayor porcentaje de falla que un compañero que estuvo menos horas pero cometió el error.
* **Calibración de `FACTOR_COMPLEJIDAD`**: Si el factor asignado a componentes complejos (`MODULO VENTILACIÓN`) es bajo respecto al esfuerzo real, los operarios evitarán esas tareas para proteger su indicador frente a componentes simples (`PAREDES`). Se recomienda calibrar el factor combinando criterio técnico con la mediana histórica de HH de `402_DETALLE_OT_HH`.
* **Acceso exclusivo para Gerencia y Reportes Entregables**: La Web App se despliega restringida únicamente a cuentas de gerencia/jefatura (`Execute as: Me` + validación de usuarios autorizados), eliminando riesgos de exposición de datos entre operarios. Desde la misma Web App se podrán generar y exportar/imprimir dos formatos de informe:
  * **Informe General (Gerencia)**: Ranking trimestral, % de bono sugerido, comparativa por `CECO`/`PROCESO` y matriz de brechas de capacitación.
  * **Informe Individual (Entrega al Operario)**: Ficha en formato imprimible/PDF con el desglose transparente de sus HH por componente, fallas acotadas por proceso, nota de evaluación y registros de asistencia/atrasos.

### 4. Contradicciones Inventivas e Ideal Final
* **Bono agregado vs. Capacitación accionable**: Un puntaje único sirve para pagar bonos, pero oculta qué enseñar. El sistema debe calcular el índice compuesto para el bono y, en paralelo, mantener una matriz desagregada `Operario × Proceso × Tipo de Falla` + preguntas técnicas de `851_DET_EV_DESEMP` para emitir alertas concretas de capacitación.
* **Tabla de Configuración Inicial Propuesta (`00_CONFIG_KPI`)**:
  * **Pesos sugeridos (editables, suma = 100%)**: Productividad ajustada por complejidad (`35%`), Calidad (`30%`), Asistencia y Puntualidad (`20%`), Evaluación de Desempeño (`15%`).
  * **Penalización de Asistencia (por evento o por hora, editable)**: Falla injustificada (mayor descuento, ej. `-15 pts` por evento), Atraso (ej. `-5 pts` por evento o tramo de minutos), Permiso sin goce de sueldo (ej. `-3 pts` por evento o proporcional a `CANT_HORAS`), A cuenta de vacaciones (`0 pts`).
  * **Lista de exclusión de cargos**: Lista explícita en `00_CONFIG_KPI` (ej. `JEFE DE OPERACIONES`, `PREVENCIONISTA DE RIESGOS`, `JEFE DE MONTAJE Y SERVICIOS`, `GUARDIA-RONDIN`, etc.) además de `SUPERVISION = YES`.

---

## Goals vs. Non-Goals

* **In-Scope Goals:**
  * Consolidar datos trimestrales desde `410_PROCESO`, `800_EQUIPOS` y `700_TRABAJADOR` filtrando operarios de producción directa activos.
  * Implementar prorrateo de HH solapadas, descuento de reprocesos (`MOTIVO_REPROCESO`) y ajuste por `FACTOR_COMPLEJIDAD` (nueva columna en `412_COMPONENTES`).
  * Acotar fallas de `450_CHECKLIST_CALIDAD` por `PROCESO` (`451_FALLAS_CALIDAD`) y ponderar por participación de HH.
  * Proveer una tabla de configuración editable (`00_CONFIG_KPI`) para pesos, penalizaciones, cargos excluidos y tramos de bono, con cierre inmutable por trimestre.
  * Entregar una Web App en Google Apps Script de uso exclusivo para gerencia (ranking, simulador, brechas de capacitación, monitor de anomalías y cierre trimestral) con generación de informes entregables (general e individual en PDF/imprimible).
* **Out-of-Scope Non-Goals:**
  * Modificar los flujos de captura actuales en AppSheet de los tres libros originales (salvo agregar la columna `FACTOR_COMPLEJIDAD` en `412_COMPONENTES`).
  * Integrar relojes control biométricos externos si los atrasos ya viven en `710_SOLICITUD_PERMISO`.
  * Cálculo automático de liquidaciones de sueldo o transferencias bancarias (el sistema entrega el puntaje y % de cumplimiento/bono como insumo para RRHH).

---

## Alternatives Weighed

* **Cálculo en tiempo real dentro de la Web App sin caché ETL**: Descartado por riesgo alto de timeouts y lentitud en Google Apps Script al leer múltiples libros de gran volumen en cada petición.
* **Penalización plana por `ID_OT` completa en calidad**: Descartado por el usuario; castigaría a operarios de otros procesos (ej. `CORTE Y PLEGADO`) por fallas ocurridas en `ARMADO` o `SOLDADURA`.
* **Comparar HH por componente sin `FACTOR_COMPLEJIDAD` (solo promedio histórico)**: Parcialmente considerado; se opta por agregar `FACTOR_COMPLEJIDAD` en `412_COMPONENTES` apoyado en datos históricos para mayor transparencia y control operativo.

---

## Key Decisions & Staging for Next Steps

* **Llave única de cruce**: RUT sin guion normalizado entre `700_TRABAJADOR`, `402_DETALLE_OT_HH`, `850_EVALUACION_DESEMPEÑO` y `710_SOLICITUD_PERMISO`.
* **Separación de fuentes**: Calidad se evalúa solo desde `450_CHECKLIST_CALIDAD` (acotada a `PROCESO`), y las HH de `402_DETALLE_OT_HH` se dedican a productividad.
* **Control de completitud y cierre**: Evaluación de desempeño obligatoria para todo operario activo antes de ejecutar el cierre inmutable (snapshot) del trimestre.
* **Acceso y entregables**: Web App restringida a gerencia, con motor ETL en libro consolidador (`900_KPI_OPERACIONES`) y exportación de informes general e individual.
* **Pendiente por calibrar en diseño (`/egm-draft`)**:
  1. Escala y valores iniciales de `FACTOR_COMPLEJIDAD` en `412_COMPONENTES` (ej. escala 1.0 a 3.0 o HH estándar por unidad).
  2. Lista exacta de correos de gerencia autorizados y formato visual del informe individual entregable.
