/**
 * WebApp.gs - Endpoints de la aplicación web para Gerencia
 */

function doGet() {
  return HtmlService.createHtmlOutputFromFile("Index")
    .setTitle("KPI Operaciones — Panel Gerencial")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Carga inicial del tablero gerencial desde el libro consolidador (900_KPI_OPERACIONES).
 */
function obtenerDatosDashboard() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cfg = leerConfiguracionKPI();

  const resumen = leerTablaSimple(ss, HOJAS_CONSOLIDADOR.RESUMEN);
  const calidad = leerTablaSimple(ss, HOJAS_CONSOLIDADOR.DETALLE_CALIDAD);
  const anomalias = leerTablaSimple(ss, HOJAS_CONSOLIDADOR.ANOMALIAS);
  const cierres = leerTablaSimple(ss, HOJAS_CONSOLIDADOR.CIERRES);

  const trimestresSet = new Set();
  for (const r of resumen) {
    if (r[0]) trimestresSet.add(String(r[0]));
  }
  const trimestres = Array.from(trimestresSet).sort().reverse();

  return {
    usuario: Session.getActiveUser().getEmail() || "Gerencia",
    config: {
      pesos: cfg.pesos,
      tramos: cfg.tramos,
    },
    trimestres,
    resumen,
    calidad,
    anomalias,
    cierres,
  };
}

/**
 * Obtiene el detalle de OTs y calidad de un operario específico para el Informe Individual.
 */
function obtenerDetalleOperario(trimestre, rut) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const rutNorm = normRut(rut);

  const prodRows = leerTablaSimple(ss, HOJAS_CONSOLIDADOR.DETALLE_PROD).filter(
    (r) => String(r[0]) === trimestre && normRut(r[1]) === rutNorm
  );

  const calRows = leerTablaSimple(ss, HOJAS_CONSOLIDADOR.DETALLE_CALIDAD).filter(
    (r) => String(r[0]) === trimestre && normRut(r[8]) === rutNorm
  );

  return {
    produccion: prodRows,
    calidad: calRows,
  };
}

/**
 * Ejecuta el ETL bajo demanda desde la interfaz web.
 */
function sincronizarDesdeWeb() {
  const resultadoETL = ejecutarETL();
  const datos = obtenerDatosDashboard();
  return {
    etl: resultadoETL,
    dashboard: datos,
  };
}

/**
 * Congela un snapshot inmutable del trimestre en 99_CIERRES_TRIMESTRALES.
 */
function cerrarTrimestre(trimestre, pesosSimulados, forzarConAnomalias) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cfg = leerConfiguracionKPI();
  const pesos = pesosSimulados || cfg.pesos;

  const cierres = leerTablaSimple(ss, HOJAS_CONSOLIDADOR.CIERRES);
  if (cierres.some((c) => String(c[1]) === trimestre)) {
    throw new Error(`El trimestre ${trimestre} ya cuenta con un cierre inmutable registrado.`);
  }

  const anomalias = leerTablaSimple(ss, HOJAS_CONSOLIDADOR.ANOMALIAS).filter(
    (a) => String(a[1]) === trimestre && String(a[3]) === "SIN_EVALUACION_TRIMESTRAL" && String(a[7]) === "PENDIENTE"
  );
  if (anomalias.length > 0 && !forzarConAnomalias) {
    throw new Error(
      `BLOQUEO_EVALUACION: Existen ${anomalias.length} operarios sin evaluación de desempeño en ${trimestre}. Regulariza las evaluaciones antes de cerrar.`
    );
  }

  const resumen = leerTablaSimple(ss, HOJAS_CONSOLIDADOR.RESUMEN).filter(
    (r) => String(r[0]) === trimestre
  );
  if (resumen.length === 0) {
    throw new Error(`No hay registros en 01_RESUMEN_TRIMESTRAL para ${trimestre}.`);
  }

  const idCierre = "CIERRE-" + trimestre + "-" + Utilities.formatDate(new Date(), "America/Santiago", "yyyyMMddHHmm");
  const fechaCierre = formatIsoDate(new Date());
  const usuario = Session.getActiveUser().getEmail() || "Gerencia";
  const pesosJson = JSON.stringify(pesos);

  const filasCierre = resumen.map((r) => {
    const scoreProd = parseNum(r[7], 0);
    const scoreCal = parseNum(r[9], 0);
    const scoreAsist = parseNum(r[13], 0);
    const scoreDes = parseNum(r[15], 0);

    const kpiFinal = roundDec(
      scoreProd * (pesos.PRODUCTIVIDAD || 0) +
      scoreCal * (pesos.CALIDAD || 0) +
      scoreAsist * (pesos.ASISTENCIA_PUNTUALIDAD || 0) +
      scoreDes * (pesos.EVALUACION_DESEMPENO || 0),
      1
    );

    let tramo = "BAJO_META";
    let pctBono = 0;
    for (const tr of cfg.tramos) {
      if (kpiFinal >= tr.minPts) {
        tramo = tr.nombre;
        pctBono = tr.pctBono;
        break;
      }
    }

    return [idCierre, trimestre, fechaCierre, usuario, r[1], r[2], kpiFinal, tramo, pctBono, pesosJson];
  });

  const sheetCierres = ss.getSheetByName(HOJAS_CONSOLIDADOR.CIERRES);
  const startRow = Math.max(2, sheetCierres.getLastRow() + 1);
  sheetCierres.getRange(startRow, 1, filasCierre.length, filasCierre[0].length).setValues(filasCierre);

  return {
    idCierre,
    registrosCerrados: filasCierre.length,
  };
}

function leerTablaSimple(ss, nombreHoja) {
  const sheet = ss.getSheetByName(nombreHoja);
  if (!sheet) return [];
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow <= 1 || lastCol === 0) return [];
  const data = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  return data.map((row) =>
    row.map((cell) => (cell instanceof Date ? formatIsoDate(cell) : cell))
  );
}
