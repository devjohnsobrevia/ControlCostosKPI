/**
 * Sirve la interfaz web del Dashboard de Control de Costos de Proyectos.
 */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('Control de Costos de Proyectos')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Busca una hoja por nombre ignorando espacios extra o diferencias de mayúsculas.
 */
function findSheetFlexible_(ss, candidateNames) {
  var names = Array.isArray(candidateNames) ? candidateNames : [candidateNames];
  var sheets = ss.getSheets();
  for (var n = 0; n < names.length; n++) {
    var target = String(names[n]).trim().toUpperCase();
    for (var s = 0; s < sheets.length; s++) {
      if (sheets[s].getName().trim().toUpperCase() === target) {
        return sheets[s];
      }
    }
  }
  return null;
}

/**
 * Normaliza texto de encabezados (sin tildes, mayúsculas, espacios limpios).
 */
function normalizeHeader_(s) {
  return String(s || '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Normaliza claves de OT o Proyecto eliminando decimales residuales (.0).
 */
function cleanKey_(val) {
  if (val === null || val === undefined) return '';
  return String(val).trim().replace(/\.0$/, '');
}

/**
 * Detecta en qué fila (0..9) están los encabezados reales de la hoja.
 */
function findHeaderRowIndex_(values, expectedCols) {
  var maxScan = Math.min(values.length, 10);
  var normalizedExpected = expectedCols.map(normalizeHeader_);

  for (var r = 0; r < maxScan; r++) {
    var rowNorm = values[r].map(normalizeHeader_);
    var matches = 0;
    for (var e = 0; e < normalizedExpected.length; e++) {
      if (rowNorm.indexOf(normalizedExpected[e]) !== -1) {
        matches++;
      }
    }
    if (matches >= 2) {
      return r;
    }
  }
  return 0;
}

/**
 * Busca el índice de una columna por nombre, aceptando alias y fallback.
 */
function getColumnIndex_(headers, targetNames, fallbackIndex) {
  var targets = Array.isArray(targetNames) ? targetNames : [targetNames];
  for (var t = 0; t < targets.length; t++) {
    var target = normalizeHeader_(targets[t]);
    for (var i = 0; i < headers.length; i++) {
      if (normalizeHeader_(headers[i]) === target) {
        return i;
      }
    }
  }
  return fallbackIndex;
}

/**
 * Convierte celdas numéricas o textos formateados a número limpio.
 */
function parseNumericValue_(val) {
  if (typeof val === 'number') {
    return isNaN(val) ? 0 : val;
  }
  if (val === null || val === undefined || val === '') {
    return 0;
  }
  var cleaned = String(val)
    .replace(/[^0-9,.-]/g, '')
    .replace(/\.(?=\d{3}(?:[,.]|$))/g, '')
    .replace(',', '.');
  var parsed = parseFloat(cleaned);
  return isNaN(parsed) ? 0 : parsed;
}

/**
 * Extrae clave ordenable 'YYYY-MM' y etiqueta 'MM-YYYY' desde Date, serial o texto.
 */
function extractYearMonth_(dateVal, tz) {
  if (dateVal instanceof Date && !isNaN(dateVal.getTime())) {
    return {
      key: Utilities.formatDate(dateVal, tz, 'yyyy-MM'),
      label: Utilities.formatDate(dateVal, tz, 'MM-yyyy')
    };
  }

  if (typeof dateVal === 'number' && dateVal > 20000 && dateVal < 90000) {
    var jsDate = new Date(Math.round((dateVal - 25569) * 86400 * 1000));
    if (!isNaN(jsDate.getTime())) {
      return {
        key: Utilities.formatDate(jsDate, tz, 'yyyy-MM'),
        label: Utilities.formatDate(jsDate, tz, 'MM-yyyy')
      };
    }
  }

  var str = String(dateVal || '').trim();
  if (!str) {
    return { key: '9999-99', label: 'Sin Fecha' };
  }

  var isoMatch = str.match(/^(\d{4})[-/](\d{1,2})/);
  if (isoMatch) {
    var y1 = isoMatch[1];
    var m1 = ('0' + isoMatch[2]).slice(-2);
    return { key: y1 + '-' + m1, label: m1 + '-' + y1 };
  }

  var latamMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (latamMatch) {
    var m2 = ('0' + latamMatch[2]).slice(-2);
    var y2 = latamMatch[3];
    return { key: y2 + '-' + m2, label: m2 + '-' + y2 };
  }

  var myMatch = str.match(/^(\d{1,2})[-/](\d{4})$/);
  if (myMatch) {
    var m3 = ('0' + myMatch[1]).slice(-2);
    var y3 = myMatch[2];
    return { key: y3 + '-' + m3, label: m3 + '-' + y3 };
  }

  return { key: '9999-99', label: 'Sin Fecha' };
}

/**
 * Lee y normaliza los registros de la hoja "CONSOLIDADO_COSTOS".
 */
function getConsolidadoRows_(ss) {
  var sheet = findSheetFlexible_(ss, ['CONSOLIDADO_COSTOS']);
  if (!sheet) return [];

  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow <= 1 || lastCol < 1) return [];

  var range = sheet.getRange(1, 1, lastRow, Math.max(lastCol, 7));
  var values = range.getValues();
  var displayValues = range.getDisplayValues();
  var hdrRow = findHeaderRowIndex_(values, ['ID_PROYECTO', 'DESCRIPCION_COMPONENTE', 'COSTO_TOTAL']);
  var headers = values[hdrRow];

  var idxProject = getColumnIndex_(headers, ['ID_PROYECTO'], 0);
  var idxComponent = getColumnIndex_(headers, ['DESCRIPCION_COMPONENTE'], 1);
  var idxHH = getColumnIndex_(headers, ['COSTO_HH'], 2);
  var idxMaterials = getColumnIndex_(headers, ['COSTO_MATERIALES'], 3);
  var idxSupplies = getColumnIndex_(headers, ['COSTO_INSUMOS'], 4);
  var idxTotal = getColumnIndex_(headers, ['COSTO_TOTAL'], 5);
  var idxNombre = getColumnIndex_(headers, ['NOMBRE_PROYECTO'], 6);

  var result = [];

  for (var i = hdrRow + 1; i < values.length; i++) {
    var row = values[i];
    var disp = displayValues[i];
    var isRowEmpty = row.every(function (cell) {
      return cell === '' || cell === null || cell === undefined || String(cell).trim() === '';
    });
    if (isRowEmpty) continue;

    var idProyecto = cleanKey_(disp[idxProject] || row[idxProject]);
    var descripcionComponente = String(disp[idxComponent] || row[idxComponent] || '').trim();
    var nombreProyecto = String(disp[idxNombre] || row[idxNombre] || '').trim();

    var costoHH = parseNumericValue_(row[idxHH]);
    var costoMateriales = parseNumericValue_(row[idxMaterials]);
    var costoInsumos = parseNumericValue_(row[idxSupplies]);

    var rawTotal = row[idxTotal];
    var costoTotal = (rawTotal === '' || rawTotal === null || rawTotal === undefined)
      ? (costoHH + costoMateriales + costoInsumos)
      : parseNumericValue_(rawTotal);

    result.push({
      ID_PROYECTO: idProyecto,
      NOMBRE_PROYECTO: nombreProyecto,
      DESCRIPCION_COMPONENTE: descripcionComponente,
      COSTO_HH: costoHH,
      COSTO_MATERIALES: costoMateriales,
      COSTO_INSUMOS: costoInsumos,
      COSTO_TOTAL: costoTotal
    });
  }

  return result;
}

/**
 * Lee y normaliza las cantidades físicas de la hoja "METRICAS_PROYECTO".
 */
function getMetricasRows_(ss) {
  var sheet = findSheetFlexible_(ss, ['METRICAS_PROYECTO']);
  if (!sheet) return [];

  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow <= 1 || lastCol < 1) return [];

  var range = sheet.getRange(1, 1, lastRow, Math.max(lastCol, 4));
  var values = range.getValues();
  var displayValues = range.getDisplayValues();
  var hdrRow = findHeaderRowIndex_(values, ['ID_PROYECTO', 'DESCRIPCION_COMPONENTE', 'CANTIDAD']);
  var headers = values[hdrRow];

  var idxProject = getColumnIndex_(headers, ['ID_PROYECTO'], 0);
  var idxComponent = getColumnIndex_(headers, ['DESCRIPCION_COMPONENTE'], 1);
  var idxUnit = getColumnIndex_(headers, ['UNIDAD'], 2);
  var idxQty = getColumnIndex_(headers, ['CANTIDAD'], 3);

  var metricas = [];

  for (var i = hdrRow + 1; i < values.length; i++) {
    var row = values[i];
    var disp = displayValues[i];
    var isRowEmpty = row.every(function (cell) {
      return cell === '' || cell === null || cell === undefined || String(cell).trim() === '';
    });
    if (isRowEmpty) continue;

    var idProyecto = cleanKey_(disp[idxProject] || row[idxProject]);
    var descripcionComponente = String(disp[idxComponent] || row[idxComponent] || '').trim();
    var unidad = String(disp[idxUnit] || row[idxUnit] || '').trim().toUpperCase();
    var cantidad = parseNumericValue_(row[idxQty]);

    if (!idProyecto || !descripcionComponente || cantidad <= 0) continue;

    metricas.push({
      ID_PROYECTO: idProyecto,
      DESCRIPCION_COMPONENTE: descripcionComponente,
      UNIDAD: unidad || 'UN',
      CANTIDAD: cantidad
    });
  }

  return metricas;
}

/**
 * Lee y normaliza el presupuesto y porcentaje de avance de la hoja "PRESUPUESTO_AVANCE".
 */
function getPresupuestoRows_(ss) {
  var sheet = findSheetFlexible_(ss, ['PRESUPUESTO_AVANCE']);
  if (!sheet) return [];

  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow <= 1 || lastCol < 1) return [];

  var range = sheet.getRange(1, 1, lastRow, Math.max(lastCol, 3));
  var values = range.getValues();
  var displayValues = range.getDisplayValues();
  var hdrRow = findHeaderRowIndex_(values, ['ID_PROYECTO', 'PRESUPUESTO_TOTAL', 'PORCENTAJE_AVANCE']);
  var headers = values[hdrRow];

  var idxProject = getColumnIndex_(headers, ['ID_PROYECTO'], 0);
  var idxBudget = getColumnIndex_(headers, ['PRESUPUESTO_TOTAL'], 1);
  var idxProgress = getColumnIndex_(headers, ['PORCENTAJE_AVANCE'], 2);

  var presupuestos = [];

  for (var i = hdrRow + 1; i < values.length; i++) {
    var row = values[i];
    var dispRow = displayValues[i];

    var isRowEmpty = row.every(function (cell) {
      return cell === '' || cell === null || cell === undefined || String(cell).trim() === '';
    });
    if (isRowEmpty) continue;

    var idProyecto = cleanKey_(dispRow[idxProject] || row[idxProject]);
    if (!idProyecto) continue;

    var presupuestoTotal = parseNumericValue_(row[idxBudget]);
    var rawDispPct = String(dispRow[idxProgress] || '').trim();
    var porcentajeAvance = 0;

    if (rawDispPct.indexOf('%') !== -1) {
      porcentajeAvance = parseNumericValue_(rawDispPct);
    } else {
      var numPct = parseNumericValue_(row[idxProgress]);
      porcentajeAvance = (numPct > 0 && numPct <= 1) ? (numPct * 100) : numPct;
    }

    presupuestos.push({
      ID_PROYECTO: idProyecto,
      PRESUPUESTO_TOTAL: presupuestoTotal,
      PORCENTAJE_AVANCE: porcentajeAvance
    });
  }

  return presupuestos;
}

/**
 * Construye el Flujo Mensual por Proyecto y Componente WBS cruzando:
 * - 400_ID_OT
 * - 402_DETALLE_OT_HH
 * - 403_DETALLE_OT_MATERIAL
 * - 405_DETALLE_OT_INSUMOS
 * Y concilia automáticamente cualquier saldo de insumos registrado en CONSOLIDADO_COSTOS.
 */
function getFlujoMensualPayload_(ss, consolidadoRows) {
  var tz = ss.getSpreadsheetTimeZone() || Session.getScriptTimeZone() || 'America/Santiago';
  var debugInfo = { hhCount: 0, matCount: 0, insCount: 0 };

  // 1. Mapa maestro de OTs y fechas por proyecto desde 400_ID_OT
  var otMap = {};
  var latestDateByProjComp = {};
  var latestDateByProj = {};

  var sheetOT = findSheetFlexible_(ss, ['400_ID_OT']);
  if (sheetOT && sheetOT.getLastRow() > 1) {
    var rangeOT = sheetOT.getDataRange();
    var valsOT = rangeOT.getValues();
    var dispOT = rangeOT.getDisplayValues();
    var hdrRowOT = findHeaderRowIndex_(valsOT, ['ID_OT', 'ID_PROYECTO', 'ID_COMPONENTE']);
    var hdrOT = valsOT[hdrRowOT];

    var idxOtId = getColumnIndex_(hdrOT, ['ID_OT'], 0);
    var idxOtDate = getColumnIndex_(hdrOT, ['FECHA_OT'], 2);
    var idxOtProj = getColumnIndex_(hdrOT, ['ID_PROYECTO'], 3);
    var idxOtCompId = getColumnIndex_(hdrOT, ['ID_COMPONENTE'], 4);
    var idxOtCompName = getColumnIndex_(hdrOT, ['COMPONENTE_NOMBRE', 'DESCRIPCION_COMPONENTE'], 37);
    var idxOtEquipo = getColumnIndex_(hdrOT, ['EQUIPO'], 39);

    for (var i = hdrRowOT + 1; i < valsOT.length; i++) {
      var r = valsOT[i];
      var d = dispOT[i];
      var otKey = cleanKey_(d[idxOtId] || r[idxOtId]);
      if (!otKey) continue;

      var pId = cleanKey_(d[idxOtProj] || r[idxOtProj]);
      var cId = cleanKey_(d[idxOtCompId] || r[idxOtCompId]);
      var cName = String(d[idxOtCompName] || r[idxOtCompName] || '').trim();
      var eq = String(d[idxOtEquipo] || r[idxOtEquipo] || '').trim();
      var fOt = r[idxOtDate];

      otMap[otKey] = {
        idProyecto: pId,
        idComponente: cId,
        compNombre: cName,
        equipo: eq,
        fechaOt: fOt
      };

      if (pId && fOt) {
        var ymOt = extractYearMonth_(fOt, tz);
        if (ymOt.key !== '9999-99') {
          if (!latestDateByProj[pId] || ymOt.key > latestDateByProj[pId].key) {
            latestDateByProj[pId] = ymOt;
          }
          var pcKey = pId + '||' + normalizeHeader_(cName);
          if (cName && (!latestDateByProjComp[pcKey] || ymOt.key > latestDateByProjComp[pcKey].key)) {
            latestDateByProjComp[pcKey] = ymOt;
          }
        }
      }
    }
  }

  var aggMap = {};
  var insSumFrom405ByProj = {};

  function addEntry(idOt, rawProj, rawCompId, rawCompName, rawEquipo, rawDate, hhVal, matVal, insVal) {
    var otInfo = (idOt && otMap[idOt]) ? otMap[idOt] : null;
    var idProyecto = cleanKey_(rawProj) || (otInfo ? otInfo.idProyecto : '');
    var idComponente = cleanKey_(rawCompId) || (otInfo ? otInfo.idComponente : '');
    var compNombre = rawCompName || (otInfo ? otInfo.compNombre : '');
    var equipo = rawEquipo || (otInfo ? otInfo.equipo : '');
    var effectiveDate = (rawDate !== '' && rawDate !== null && rawDate !== undefined)
      ? rawDate
      : (otInfo ? otInfo.fechaOt : '');

    if (!idProyecto) return false;
    if (hhVal === 0 && matVal === 0 && insVal === 0) return false;

    var ym = extractYearMonth_(effectiveDate, tz);
    var key = idProyecto + '||' + ym.key + '||' + idComponente + '||' + compNombre + '||' + equipo;

    if (!aggMap[key]) {
      aggMap[key] = {
        ID_PROYECTO: idProyecto,
        MES_KEY: ym.key,
        MES_LABEL: ym.label,
        ID_COMPONENTE: idComponente,
        COMPONENTE: compNombre,
        EQUIPO: equipo,
        HH: 0,
        MAT: 0,
        INS: 0
      };
    }
    aggMap[key].HH += hhVal;
    aggMap[key].MAT += matVal;
    aggMap[key].INS += insVal;

    if (insVal !== 0) {
      insSumFrom405ByProj[idProyecto] = (insSumFrom405ByProj[idProyecto] || 0) + insVal;
    }
    return true;
  }

  // 2. Procesar 402_DETALLE_OT_HH (MOD)
  var sheetHH = findSheetFlexible_(ss, ['402_DETALLE_OT_HH']);
  if (sheetHH && sheetHH.getLastRow() > 1) {
    var rangeHH = sheetHH.getDataRange();
    var valsHH = rangeHH.getValues();
    var dispHH = rangeHH.getDisplayValues();
    var hdrRowHH = findHeaderRowIndex_(valsHH, ['ID_OT', 'FECHA_HH', 'VALOR_HH']);
    var hdrHH = valsHH[hdrRowHH];

    var idxHhOt = getColumnIndex_(hdrHH, ['ID_OT'], 0);
    var idxHhDate = getColumnIndex_(hdrHH, ['FECHA_HH', 'FECHA'], 3);
    var idxHhProj = getColumnIndex_(hdrHH, ['ID_PROYECTO'], 10);
    var idxHhVal = getColumnIndex_(hdrHH, ['VALOR_HH'], 16);
    var idxHhCompId = getColumnIndex_(hdrHH, ['ID_COMPONENTE'], 19);
    var idxHhCompName = getColumnIndex_(hdrHH, ['DESCRIPCION_COMPONENTE', 'CATEGORIA_COMPONENTE'], 20);

    for (var h = hdrRowHH + 1; h < valsHH.length; h++) {
      var rh = valsHH[h];
      var dh = dispHH[h];
      var valHH = parseNumericValue_(rh[idxHhVal]);
      if (valHH === 0) continue;

      var addedH = addEntry(
        cleanKey_(dh[idxHhOt] || rh[idxHhOt]),
        cleanKey_(dh[idxHhProj] || rh[idxHhProj]),
        cleanKey_(dh[idxHhCompId] || rh[idxHhCompId]),
        String(dh[idxHhCompName] || rh[idxHhCompName] || '').trim(),
        '',
        rh[idxHhDate],
        valHH,
        0,
        0
      );
      if (addedH) debugInfo.hhCount++;
    }
  }

  // 3. Procesar 403_DETALLE_OT_MATERIAL (Materiales)
  var sheetMat = findSheetFlexible_(ss, ['403_DETALLE_OT_MATERIAL', '403_DETALLE_OT_MATERIALES']);
  if (sheetMat && sheetMat.getLastRow() > 1) {
    var rangeMat = sheetMat.getDataRange();
    var valsMat = rangeMat.getValues();
    var dispMat = rangeMat.getDisplayValues();
    var hdrRowMat = findHeaderRowIndex_(valsMat, ['ID_OT', 'TOTAL_MATERIAL', 'FECHA_PEDIDO']);
    var hdrMat = valsMat[hdrRowMat];

    var idxMatOt = getColumnIndex_(hdrMat, ['ID_OT'], 0);
    var idxMatCompId = getColumnIndex_(hdrMat, ['ID_COMPONENTE'], 7);
    var idxMatDate = getColumnIndex_(hdrMat, ['FECHA_PEDIDO', 'FECHA'], 10);
    var idxMatVal = getColumnIndex_(hdrMat, ['TOTAL_MATERIAL'], 12);
    var idxMatCompName = getColumnIndex_(hdrMat, ['DESCRIPCION_COMPONENTE'], 13);
    var idxMatProj = getColumnIndex_(hdrMat, ['ID_PROYECTO'], 15);
    var idxMatEquipo = getColumnIndex_(hdrMat, ['EQUIPO', 'EQUPO'], 16);

    for (var m = hdrRowMat + 1; m < valsMat.length; m++) {
      var rm = valsMat[m];
      var dm = dispMat[m];
      var valMat = parseNumericValue_(rm[idxMatVal]);
      if (valMat === 0) continue;

      var addedM = addEntry(
        cleanKey_(dm[idxMatOt] || rm[idxMatOt]),
        cleanKey_(dm[idxMatProj] || rm[idxMatProj]),
        cleanKey_(dm[idxMatCompId] || rm[idxMatCompId]),
        String(dm[idxMatCompName] || rm[idxMatCompName] || '').trim(),
        String(dm[idxMatEquipo] || rm[idxMatEquipo] || '').trim(),
        rm[idxMatDate],
        0,
        valMat,
        0
      );
      if (addedM) debugInfo.matCount++;
    }
  }

  // 4. Procesar 405_DETALLE_OT_INSUMOS (Insumos)
  var sheetIns = findSheetFlexible_(ss, ['405_DETALLE_OT_INSUMOS', '405_DETALLE_OT_INSUMO']);
  if (sheetIns && sheetIns.getLastRow() > 1) {
    var rangeIns = sheetIns.getDataRange();
    var valsIns = rangeIns.getValues();
    var dispIns = rangeIns.getDisplayValues();
    var hdrRowIns = findHeaderRowIndex_(valsIns, ['ID_OT', 'ID_PRODUCTO', 'CANTIDAD_PRODUCTO']);
    var hdrIns = valsIns[hdrRowIns];

    var idxInsOt = getColumnIndex_(hdrIns, ['ID_OT'], 0);
    var idxInsQty = getColumnIndex_(hdrIns, ['CANTIDAD_PRODUCTO', 'CANTIDAD'], 4);
    var idxInsCompId = getColumnIndex_(hdrIns, ['ID_COMPONENTE'], 7);
    var idxInsDate = getColumnIndex_(hdrIns, ['FECHA_SOLICITUD_INSUMO', 'FECHA'], 9);
    var idxInsPrice = getColumnIndex_(hdrIns, ['PRECIO_FOLDER', 'PRECIO'], 15);
    var idxInsVal = getColumnIndex_(hdrIns, ['TOTAL_LINEA', 'TOTAL_INSUMOS', 'TOTAL_INSUMO', 'TOTAL'], 16);
    var idxInsProj = getColumnIndex_(hdrIns, ['ID_PROYECTO'], 18);
    var idxInsCompName = getColumnIndex_(hdrIns, ['DESCRIPCION_COMPONENTE'], 19);

    for (var s = hdrRowIns + 1; s < valsIns.length; s++) {
      var rs = valsIns[s];
      var ds = dispIns[s];
      var valIns = parseNumericValue_(rs[idxInsVal]);
      if (valIns === 0) {
        valIns = parseNumericValue_(rs[idxInsQty]) * parseNumericValue_(rs[idxInsPrice]);
      }
      if (valIns === 0) continue;

      var addedS = addEntry(
        cleanKey_(ds[idxInsOt] || rs[idxInsOt]),
        cleanKey_(ds[idxInsProj] || rs[idxInsProj]),
        cleanKey_(ds[idxInsCompId] || rs[idxInsCompId]),
        String(ds[idxInsCompName] || rs[idxInsCompName] || '').trim(),
        '',
        rs[idxInsDate],
        0,
        0,
        valIns
      );
      if (addedS) debugInfo.insCount++;
    }
  }

  // 5. Conciliación de insumos desde CONSOLIDADO_COSTOS si quedaron líneas sin proyecto en 405
  if (Array.isArray(consolidadoRows)) {
    var insConsByProj = {};
    var insConsItemsByProj = {};

    consolidadoRows.forEach(function (cr) {
      if (!cr.ID_PROYECTO || !cr.COSTO_INSUMOS) return;
      insConsByProj[cr.ID_PROYECTO] = (insConsByProj[cr.ID_PROYECTO] || 0) + cr.COSTO_INSUMOS;
      if (!insConsItemsByProj[cr.ID_PROYECTO]) insConsItemsByProj[cr.ID_PROYECTO] = [];
      insConsItemsByProj[cr.ID_PROYECTO].push(cr);
    });

    Object.keys(insConsByProj).forEach(function (pId) {
      var targetIns = insConsByProj[pId] || 0;
      var foundIns = insSumFrom405ByProj[pId] || 0;
      var diffIns = targetIns - foundIns;

      if (Math.abs(diffIns) > 1 && targetIns > 0) {
        var factor = diffIns / targetIns;
        var items = insConsItemsByProj[pId] || [];

        items.forEach(function (item) {
          var adjIns = item.COSTO_INSUMOS * factor;
          if (Math.abs(adjIns) < 0.5) return;

          var pcKey = pId + '||' + normalizeHeader_(item.DESCRIPCION_COMPONENTE);
          var ym = latestDateByProjComp[pcKey] || latestDateByProj[pId] || { key: '9999-99', label: 'Sin Fecha' };
          var compLabel = item.DESCRIPCION_COMPONENTE || 'INSUMOS GENERALES';
          var key = pId + '||' + ym.key + '||||' + compLabel + '||';

          if (!aggMap[key]) {
            aggMap[key] = {
              ID_PROYECTO: pId,
              MES_KEY: ym.key,
              MES_LABEL: ym.label,
              ID_COMPONENTE: '',
              COMPONENTE: compLabel,
              EQUIPO: '',
              HH: 0,
              MAT: 0,
              INS: 0
            };
          }
          aggMap[key].INS += adjIns;
        });
      }
    });
  }

  var rows = Object.keys(aggMap).map(function (k) {
    return aggMap[k];
  });

  return {
    rows: rows,
    debug: debugInfo
  };
}

/**
 * Entrega todos los datos consolidados, métricas, presupuesto y flujo mensual.
 */
function getData() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var consolidado = getConsolidadoRows_(ss);
  var flujoPayload = getFlujoMensualPayload_(ss, consolidado);
  var payload = {
    consolidado: consolidado,
    metricas: getMetricasRows_(ss),
    presupuesto: getPresupuestoRows_(ss),
    flujoMensual: flujoPayload.rows,
    flujoDebug: flujoPayload.debug
  };
  return JSON.stringify(payload);
}

// =========================================================================
// SINCRONIZACIÓN CON GOOGLE SHEET "COSTO PROYECTADO POR PROYECTO"
// =========================================================================

var COSTO_PROYECTADO_SPREADSHEET_ID = '11lu_6zjxM4foElvL8rEzNet22r1CJNWSC_ORLjyc3O0';

/**
 * Convierte un índice de columna base 0 en letra A1 (0 -> A, 26 -> AA).
 */
function colIndexToLetter_(colIdx0) {
  var temp = '';
  var n = colIdx0 + 1;
  while (n > 0) {
    var rem = (n - 1) % 26;
    temp = String.fromCharCode(65 + rem) + temp;
    n = Math.floor((n - 1) / 26);
  }
  return temp;
}

/**
 * Determina si una fórmula corresponde a un subtotal vertical de la misma columna
 * (ej. =SUM(T17:T21), =SUBTOTAL(9,T17:T21), =T16+T22) que debe protegerse.
 * Las fórmulas horizontales de proyección (ej. =Q17/2, =I19-Q19-T19, =I19-SUM(K19:T19))
 * devuelven false para poder reemplazarse con el valor real.
 */
function isProtectedSubtotalFormula_(formulaStr, colIdx) {
  var f = String(formulaStr || '').trim();
  if (!f || f.charAt(0) !== '=') return false;

  // Quitar literales entre comillas para no confundir texto con referencias A1
  var stripped = f.replace(/"[^"]*"/g, '');
  var colLetter = colIndexToLetter_(colIdx).toUpperCase();
  var refRegex = /\$?([A-Z]{1,3})\$?\d+/gi;
  var match;
  var refCount = 0;
  var allSameCol = true;

  while ((match = refRegex.exec(stripped)) !== null) {
    refCount++;
    if (match[1].toUpperCase() !== colLetter) {
      allSameCol = false;
      break;
    }
  }

  if (refCount === 0 || !allSameCol) {
    return false;
  }

  return /(?:SUM|SUMA|SUBTOTAL|\+)/i.test(stripped);
}

/**
 * Parsea encabezados de mes ("07-2026", "08-26", "Ago-26", "2026-07" o Date) sin desfase por zona horaria.
 */
function parseMonthHeaderCell_(dispVal, rawVal, tz) {
  var dispStr = String(dispVal || '').trim();
  if (dispStr) {
    var mMy = dispStr.match(/^(\d{1,2})[-/](\d{4})$/);
    if (mMy) {
      var mmNum1 = Number(mMy[1]);
      if (mmNum1 >= 1 && mmNum1 <= 12) {
        var mm1 = ('0' + mmNum1).slice(-2);
        var yy1 = mMy[2];
        return { key: yy1 + '-' + mm1, label: mm1 + '-' + yy1 };
      }
    }

    var mYm = dispStr.match(/^(\d{4})[-/](\d{1,2})$/);
    if (mYm) {
      var mmNum2 = Number(mYm[2]);
      if (mmNum2 >= 1 && mmNum2 <= 12) {
        var yy2 = mYm[1];
        var mm2 = ('0' + mmNum2).slice(-2);
        return { key: yy2 + '-' + mm2, label: mm2 + '-' + yy2 };
      }
    }

    var mMyShort = dispStr.match(/^(\d{1,2})[-/](\d{2})$/);
    if (mMyShort) {
      var mmNum3 = Number(mMyShort[1]);
      if (mmNum3 >= 1 && mmNum3 <= 12) {
        var mm3 = ('0' + mmNum3).slice(-2);
        var yy3 = '20' + mMyShort[2];
        return { key: yy3 + '-' + mm3, label: mm3 + '-' + yy3 };
      }
    }

    var normDisp = normalizeHeader_(dispStr);
    var monthLookup = {
      ENE: '01', ENERO: '01', JAN: '01', JANUARY: '01',
      FEB: '02', FEBRERO: '02', FEBRUARY: '02',
      MAR: '03', MARZO: '03', MARCH: '03',
      ABR: '04', ABRIL: '04', APR: '04', APRIL: '04',
      MAY: '05', MAYO: '05',
      JUN: '06', JUNIO: '06', JUNE: '06',
      JUL: '07', JULIO: '07', JULY: '07',
      AGO: '08', AGOSTO: '08', AUG: '08', AUGUST: '08',
      SEP: '09', SEPT: '09', SEPTIEMBRE: '09', SET: '09', SETIEMBRE: '09', SEPTEMBER: '09',
      OCT: '10', OCTUBRE: '10', OCTOBER: '10',
      NOV: '11', NOVIEMBRE: '11', NOVEMBER: '11',
      DIC: '12', DICIEMBRE: '12', DEC: '12', DECEMBER: '12'
    };

    var mNameYear = normDisp.match(/^([A-Z]+)[.\s/-]+(\d{2,4})$/);
    if (mNameYear && monthLookup[mNameYear[1]]) {
      var mm4 = monthLookup[mNameYear[1]];
      var yy4 = mNameYear[2].length === 2 ? ('20' + mNameYear[2]) : mNameYear[2];
      return { key: yy4 + '-' + mm4, label: mm4 + '-' + yy4 };
    }

    var mYearName = normDisp.match(/^(\d{4})[.\s/-]+([A-Z]+)$/);
    if (mYearName && monthLookup[mYearName[2]]) {
      var yy5 = mYearName[1];
      var mm5 = monthLookup[mYearName[2]];
      return { key: yy5 + '-' + mm5, label: mm5 + '-' + yy5 };
    }
  }

  var fallback = extractYearMonth_(rawVal, tz);
  if (fallback && fallback.key !== '9999-99') {
    return fallback;
  }
  return null;
}

/**
 * Inspecciona la estructura real de una pestaña de COSTO PROYECTADO POR PROYECTO.
 */
function analyzeCostoProyectadoSheet_(sheet, tz) {
  var dataRange = sheet.getDataRange();
  var values = dataRange.getValues();
  var displayValues = dataRange.getDisplayValues();
  var formulas = dataRange.getFormulas();

  function isModHeader_(cellNorm) {
    if (!cellNorm) return false;
    var compact = cellNorm.replace(/\./g, '').trim();
    return compact === 'MOD';
  }

  var subHeaderRowIdx = -1;
  var scanLimit = Math.min(values.length, 25);
  for (var r = 0; r < scanLimit; r++) {
    var rowDisp = displayValues[r];
    var prevRowDisp = r > 0 ? displayValues[r - 1] : null;
    var hasComponente = false;
    var matOrModCount = 0;
    for (var c = 0; c < rowDisp.length; c++) {
      var cellNorm = normalizeHeader_(rowDisp[c]);
      if (cellNorm === 'COMPONENTE') hasComponente = true;
      if (prevRowDisp && normalizeHeader_(prevRowDisp[c]) === 'COMPONENTE') hasComponente = true;
      if (cellNorm.indexOf('MAT') === 0 || isModHeader_(cellNorm)) matOrModCount++;
    }
    if (hasComponente && matOrModCount >= 2) {
      subHeaderRowIdx = r;
      break;
    }
  }

  if (subHeaderRowIdx < 1) {
    throw new Error('No se encontró la fila de encabezados ("COMPONENTE" / "Mat. e insumos" / "MOD") en la hoja "' + sheet.getName() + '".');
  }

  var totalCols = displayValues[subHeaderRowIdx].length;
  var subRowDisp = displayValues[subHeaderRowIdx];

  function scanMonthsInRow_(candidateMonthRowIdx, candidateSuperRowIdx) {
    var mRowDisp = displayValues[candidateMonthRowIdx];
    var mRowRaw = values[candidateMonthRowIdx];
    var sRowDisp = candidateSuperRowIdx >= 0 ? displayValues[candidateSuperRowIdx] : [];
    var found = [];
    var stop = totalCols;

    for (var col = 0; col < totalCols; col++) {
      var superNorm = normalizeHeader_(sRowDisp[col]);
      var mDispNorm = normalizeHeader_(mRowDisp[col]);
      if (found.length > 0 && (superNorm.indexOf('COSTO REAL') !== -1 || mDispNorm.indexOf('COSTO REAL') !== -1 || mDispNorm === 'TOTAL')) {
        stop = col;
        break;
      }
      var parsedYm = parseMonthHeaderCell_(mRowDisp[col], mRowRaw[col], tz);
      if (parsedYm) {
        found.push({ col: col, ym: parsedYm });
      }
    }
    return { monthStarts: found, stopCol: stop };
  }

  var monthRowIdx = subHeaderRowIdx - 1;
  var superHeaderRowIdx = Math.max(0, subHeaderRowIdx - 2);
  var monthScan = scanMonthsInRow_(monthRowIdx, subHeaderRowIdx >= 2 ? superHeaderRowIdx : -1);

  if (monthScan.monthStarts.length === 0 && subHeaderRowIdx >= 2) {
    var altMonthRowIdx = subHeaderRowIdx - 2;
    var altSuperRowIdx = subHeaderRowIdx >= 3 ? subHeaderRowIdx - 3 : -1;
    var altScan = scanMonthsInRow_(altMonthRowIdx, altSuperRowIdx);
    if (altScan.monthStarts.length > 0) {
      monthRowIdx = altMonthRowIdx;
      superHeaderRowIdx = Math.max(0, altSuperRowIdx);
      monthScan = altScan;
    }
  }

  var monthStarts = monthScan.monthStarts;
  var stopCol = monthScan.stopCol;

  var monthsByKey = {};
  var orderedMonthKeys = [];
  for (var m = 0; m < monthStarts.length; m++) {
    var startCol = monthStarts[m].col;
    var ym = monthStarts[m].ym;
    var nextStart = (m + 1 < monthStarts.length) ? monthStarts[m + 1].col : stopCol;
    var blockEnd = Math.min(nextStart - 1, startCol + 3, stopCol - 1);

    var matCol = -1;
    var modCol = -1;
    var infoCol = -1;
    for (var bc = startCol; bc <= blockEnd; bc++) {
      var subNorm = normalizeHeader_(subRowDisp[bc]);
      if (matCol === -1 && subNorm.indexOf('MAT') === 0) {
        matCol = bc;
      } else if (subNorm.indexOf('INFO') !== -1) {
        infoCol = bc;
      } else if (modCol === -1 && isModHeader_(subNorm)) {
        modCol = bc;
      }
    }

    if (matCol !== -1 || modCol !== -1) {
      if (!monthsByKey[ym.key]) {
        monthsByKey[ym.key] = {
          key: ym.key,
          label: ym.label,
          matCol: matCol,
          modCol: modCol,
          infoCol: infoCol
        };
        orderedMonthKeys.push(ym.key);
      }
    }
  }

  // Detectar celda HH MOD del Proyecto -> Real
  var hhRealCell = null;
  for (var hr = 1; hr < subHeaderRowIdx; hr++) {
    var foundHhLabel = false;
    var maxLabelScanCol = Math.min(3, displayValues[hr].length - 1);
    for (var lc = 0; lc <= maxLabelScanCol; lc++) {
      var labelCandidate = normalizeHeader_(displayValues[hr][lc] || values[hr][lc]);
      if (labelCandidate.indexOf('HH MOD DEL PROYECTO') !== -1) {
        foundHhLabel = true;
        break;
      }
    }
    if (foundHhLabel) {
      var headerAbove = displayValues[hr - 1];
      for (var hc = 0; hc < headerAbove.length; hc++) {
        if (normalizeHeader_(headerAbove[hc]) === 'REAL') {
          hhRealCell = {
            rowIdx: hr,
            colIdx: hc,
            a1: colIndexToLetter_(hc) + (hr + 1),
            hasFormula: Boolean(formulas[hr][hc]),
            currentDisplay: String(displayValues[hr][hc] || '').trim()
          };
          break;
        }
      }
      break;
    }
  }

  // Detectar dinámicamente columnas de sección, código WBS y nombre de componente
  var firstMonthStartCol = monthStarts.length > 0 ? monthStarts[0].col : totalCols;
  var leftBoundary = -1;
  for (var lbCol = 0; lbCol < Math.min(totalCols, 8); lbCol++) {
    var lbSubNorm = normalizeHeader_(subRowDisp[lbCol]);
    var lbIsMetric = lbSubNorm.indexOf('MAT') === 0 || isModHeader_(lbSubNorm) || lbSubNorm.indexOf('PRESUP') === 0;
    if (lbCol === firstMonthStartCol || lbIsMetric) {
      leftBoundary = lbCol;
      break;
    }
  }
  if (leftBoundary < 1) {
    leftBoundary = Math.min(4, totalCols);
  }
  if (leftBoundary > 8) {
    leftBoundary = 8;
  }

  var sectionCol = 0;
  var foundSectionCol = false;
  for (var sc = 0; sc < leftBoundary && !foundSectionCol; sc++) {
    for (var sr = subHeaderRowIdx + 1; sr < values.length; sr++) {
      var sValNorm = normalizeHeader_(displayValues[sr][sc] || values[sr][sc]);
      if (
        sValNorm.indexOf('SECADORES') !== -1 ||
        sValNorm.indexOf('PLANTA TERMICA') !== -1 ||
        sValNorm.indexOf('PERSONAL') !== -1 ||
        sValNorm.indexOf('GASTOS GENERALES') !== -1 ||
        sValNorm === 'TOTAL'
      ) {
        sectionCol = sc;
        foundSectionCol = true;
        break;
      }
    }
  }

  var codeCol = Math.min(sectionCol + 1, leftBoundary - 1);
  var bestWbsCount = -1;
  var wbsRegex = /^\d{1,4}(?:[-.]\d+)?$/;
  for (var cc = 0; cc < leftBoundary; cc++) {
    var wbsCount = 0;
    for (var cr = subHeaderRowIdx + 1; cr < values.length; cr++) {
      var candCode = cleanKey_(displayValues[cr][cc] || values[cr][cc]);
      if (candCode && wbsRegex.test(candCode)) {
        wbsCount++;
      }
    }
    if (wbsCount > bestWbsCount || (wbsCount === bestWbsCount && cc === sectionCol + 1)) {
      bestWbsCount = wbsCount;
      codeCol = cc;
    }
  }
  var nameCol = (codeCol + 1 < leftBoundary) ? (codeCol + 1) : codeCol;

  // Escanear filas hoja escribibles hasta "TOTAL"
  var currentSection = 'SECADORES';
  var hasSecadoresSection = false;
  var leafRows = [];

  for (var rr = subHeaderRowIdx + 1; rr < values.length; rr++) {
    var rowDisp = displayValues[rr];
    var rowVal = values[rr];
    var sectionCellNorm = normalizeHeader_(rowDisp[sectionCol] || rowVal[sectionCol]);
    var nameCellNorm = normalizeHeader_(rowDisp[nameCol] || rowVal[nameCol]);
    var codeCellNorm = normalizeHeader_(rowDisp[codeCol] || rowVal[codeCol]);

    if (sectionCellNorm === 'TOTAL' || (sectionCellNorm === '' && (nameCellNorm === 'TOTAL' || codeCellNorm === 'TOTAL'))) {
      break;
    }

    if (sectionCellNorm.indexOf('SECADORES') !== -1) {
      currentSection = 'SECADORES';
      hasSecadoresSection = true;
      continue;
    }
    if (sectionCellNorm.indexOf('PLANTA TERMICA') !== -1) {
      currentSection = 'PLANTA_TERMICA';
      continue;
    }
    if (sectionCellNorm.indexOf('PERSONAL') !== -1 || sectionCellNorm.indexOf('GASTOS GENERALES') !== -1) {
      currentSection = 'GASTOS_GENERALES';
      continue;
    }

    if (sectionCol !== codeCol && sectionCol !== nameCol && sectionCellNorm !== '') {
      continue;
    }

    var code = cleanKey_(rowDisp[codeCol] || rowVal[codeCol]);
    if (!code) continue;

    var nameRaw = String(rowDisp[nameCol] || rowVal[nameCol] || '').trim();
    leafRows.push({
      rowIdx: rr,
      rowNumber: rr + 1,
      section: currentSection,
      code: code,
      nameRaw: nameRaw,
      nameNorm: normalizeHeader_(nameRaw)
    });
  }

  return {
    subHeaderRowIdx: subHeaderRowIdx,
    monthsByKey: monthsByKey,
    orderedMonthKeys: orderedMonthKeys,
    hhRealCell: hhRealCell,
    hasSecadoresSection: hasSecadoresSection,
    leafRows: leafRows,
    displayValues: displayValues,
    formulas: formulas
  };
}

/**
 * Empareja un registro del flujo mensual con la fila hoja correspondiente en la hoja destino.
 */
function matchFlowRowToTargetLeaf_(entry, layout) {
  var equipoNorm = normalizeHeader_(entry.EQUIPO);
  var code = cleanKey_(entry.ID_COMPONENTE);
  var compNorm = normalizeHeader_(entry.COMPONENTE);

  var sectionPriority;
  if (layout.hasSecadoresSection) {
    if (equipoNorm.indexOf('PLANTA TERMICA') !== -1 || equipoNorm.indexOf('CALDERA') !== -1) {
      sectionPriority = ['PLANTA_TERMICA', 'SECADORES', 'GASTOS_GENERALES'];
    } else {
      sectionPriority = ['SECADORES', 'GASTOS_GENERALES', 'PLANTA_TERMICA'];
    }
  } else {
    sectionPriority = ['PLANTA_TERMICA', 'GASTOS_GENERALES', 'SECADORES'];
  }

  // Paso 1: match por código exacto respetando prioridad de sección
  if (code) {
    for (var s1 = 0; s1 < sectionPriority.length; s1++) {
      var targetSec1 = sectionPriority[s1];
      for (var i = 0; i < layout.leafRows.length; i++) {
        var leaf1 = layout.leafRows[i];
        if (leaf1.section === targetSec1 && leaf1.code === code) {
          return leaf1;
        }
      }
    }
  }

  // Paso 2: match por nombre normalizado y alias comunes
  if (compNorm) {
    var compAliases = [compNorm];
    if (compNorm === 'OPCIONALES' || compNorm === 'OPCIONALES PT') {
      compAliases.push('OPCIONALES', 'OPCIONALES PT', 'OTROS OPCIONALES');
    } else if (compNorm === 'CANALIZACION Y CABLES SEC' || compNorm === 'CANALIZACION Y CABLES SEC.') {
      compAliases.push('CANALIZACION Y CABLES SEC.', 'CANALIZACION Y CABLES SEC');
    } else if (compNorm.indexOf('MANTENCION FABRICA') !== -1) {
      compAliases.push('MANTENCION FABRICA - LOGISTICA', 'MANTENCION FABRICA');
    } else if (compNorm.indexOf('SUPERVISION FABRICA') !== -1) {
      compAliases.push('SUPERVISION FABRICA');
    }

    for (var s2 = 0; s2 < sectionPriority.length; s2++) {
      var targetSec2 = sectionPriority[s2];
      for (var j = 0; j < layout.leafRows.length; j++) {
        var leaf2 = layout.leafRows[j];
        if (leaf2.section === targetSec2 && leaf2.nameNorm && compAliases.indexOf(leaf2.nameNorm) !== -1) {
          return leaf2;
        }
      }
    }
  }

  return null;
}

/**
 * Lista las pestañas disponibles del Google Sheet "COSTO PROYECTADO POR PROYECTO".
 */
function getCostoProyectadoSheets() {
  try {
    var targetSs = SpreadsheetApp.openById(COSTO_PROYECTADO_SPREADSHEET_ID);
    var sheets = targetSs.getSheets().map(function (sh) {
      return {
        name: sh.getName(),
        gid: sh.getSheetId()
      };
    });
    return JSON.stringify({
      ok: true,
      spreadsheetId: COSTO_PROYECTADO_SPREADSHEET_ID,
      spreadsheetName: targetSs.getName(),
      spreadsheetUrl: targetSs.getUrl(),
      sheets: sheets
    });
  } catch (err) {
    return JSON.stringify({
      ok: false,
      error: 'No se pudo acceder al archivo COSTO PROYECTADO POR PROYECTO (' + err.message + '). Si acabas de actualizar el script, publica/reautoriza la WebApp.'
    });
  }
}

/**
 * Previsualiza o escribe los valores reales del flujo mensual en la pestaña destino de COSTO PROYECTADO POR PROYECTO.
 */
function syncFlujoToCostoProyectado(paramsJson) {
  try {
    var params = typeof paramsJson === 'string' ? JSON.parse(paramsJson) : (paramsJson || {});
    var projectId = cleanKey_(params.projectId);
    var targetSheetName = String(params.targetSheetName || '').trim();
    var mode = params.mode === 'upto' ? 'upto' : 'single';
    var selectedMonthKey = String(params.selectedMonthKey || '').trim();
    var updateHhReal = params.updateHhReal !== false;
    var dryRun = params.dryRun === true;

    if (!projectId) {
      return JSON.stringify({ ok: false, error: 'Debes seleccionar un proyecto origen.' });
    }
    if (!targetSheetName) {
      return JSON.stringify({ ok: false, error: 'Debes seleccionar una pestaña destino.' });
    }
    if (!selectedMonthKey || selectedMonthKey === 'ALL' || selectedMonthKey === '9999-99') {
      return JSON.stringify({ ok: false, error: 'Debes seleccionar un mes específico válido (MM-AAAA).' });
    }

    var sourceSs = SpreadsheetApp.getActiveSpreadsheet();
    var consolidado = getConsolidadoRows_(sourceSs);
    var flujoPayload = getFlujoMensualPayload_(sourceSs, consolidado);

    var targetSs = SpreadsheetApp.openById(COSTO_PROYECTADO_SPREADSHEET_ID);
    var targetSheet = findSheetFlexible_(targetSs, [targetSheetName]);
    if (!targetSheet) {
      return JSON.stringify({ ok: false, error: 'No se encontró la pestaña "' + targetSheetName + '" en el archivo destino.' });
    }

    var targetTz = targetSs.getSpreadsheetTimeZone() || Session.getScriptTimeZone() || 'America/Santiago';
    var layout = analyzeCostoProyectadoSheet_(targetSheet, targetTz);

    if (!layout.monthsByKey[selectedMonthKey]) {
      var availableLabels = layout.orderedMonthKeys.map(function (k) {
        return layout.monthsByKey[k].label;
      }).join(', ');
      return JSON.stringify({
        ok: false,
        error: 'El mes seleccionado (' + selectedMonthKey + ') no existe en "' + targetSheet.getName() + '". Meses encontrados en la hoja: ' + (availableLabels || 'ninguno')
      });
    }

    var monthKeysToSync = mode === 'upto'
      ? layout.orderedMonthKeys.filter(function (mk) { return mk <= selectedMonthKey; })
      : [selectedMonthKey];

    var monthSet = {};
    monthKeysToSync.forEach(function (mk) { monthSet[mk] = true; });

    var projectRows = flujoPayload.rows.filter(function (r) {
      return cleanKey_(r.ID_PROYECTO) === projectId;
    });

    // Agregar por fila hoja + mes y calcular MOD acumulado hasta el corte
    var aggByRowMonth = {};
    var unmatchedMap = {};
    var totalProjectModRaw = 0;

    projectRows.forEach(function (entry) {
      var mk = String(entry.MES_KEY || '').trim();
      var hhVal = Number(entry.HH) || 0;
      if (mk && (mk <= selectedMonthKey || mk === '9999-99')) {
        totalProjectModRaw += hhVal;
      }

      if (!monthSet[mk]) return;

      var matInsVal = (Number(entry.MAT) || 0) + (Number(entry.INS) || 0);
      var leaf = matchFlowRowToTargetLeaf_(entry, layout);
      if (!leaf) {
        if (Math.abs(matInsVal) >= 1 || Math.abs(hhVal) >= 1) {
          var uKey = mk + '||' + cleanKey_(entry.ID_COMPONENTE) + '||' + normalizeHeader_(entry.COMPONENTE);
          if (!unmatchedMap[uKey]) {
            unmatchedMap[uKey] = {
              monthLabel: entry.MES_LABEL || mk,
              code: cleanKey_(entry.ID_COMPONENTE) || '—',
              component: entry.COMPONENTE || entry.EQUIPO || 'Sin nombre',
              matInsMM: 0,
              modMM: 0
            };
          }
          unmatchedMap[uKey].matInsMM += matInsVal / 1000000;
          unmatchedMap[uKey].modMM += hhVal / 1000000;
        }
        return;
      }

      var rKey = leaf.rowIdx + '||' + mk;
      if (!aggByRowMonth[rKey]) {
        aggByRowMonth[rKey] = { matIns: 0, mod: 0 };
      }
      aggByRowMonth[rKey].matIns += matInsVal;
      aggByRowMonth[rKey].mod += hhVal;
    });

    var cellWritesByCol = {};
    var writtenA1s = [];
    var changesPreview = [];
    var writtenCount = 0;
    var clearedCount = 0;
    var skippedFormulaCount = 0;

    function queueCellUpdate(leaf, monthMeta, colIdx, metricLabel, rawAmount) {
      if (colIdx === -1 || colIdx === undefined) return;
      var rIdx = leaf.rowIdx;
      var formulaStr = layout.formulas[rIdx] ? layout.formulas[rIdx][colIdx] : '';
      if (isProtectedSubtotalFormula_(formulaStr, colIdx)) {
        skippedFormulaCount++;
        return;
      }

      var valMM = Math.round(((rawAmount || 0) / 1000000) * 100) / 100;
      var prevDisp = String((layout.displayValues[rIdx] && layout.displayValues[rIdx][colIdx]) || '').trim();
      var a1 = colIndexToLetter_(colIdx) + (rIdx + 1);

      if (!cellWritesByCol[colIdx]) cellWritesByCol[colIdx] = [];

      if (Math.abs(valMM) >= 0.01) {
        cellWritesByCol[colIdx].push({ rowIdx: rIdx, value: valMM });
        writtenA1s.push(a1);
        writtenCount++;
        changesPreview.push({
          month: monthMeta.label,
          code: leaf.code,
          component: leaf.nameRaw || leaf.code,
          metric: metricLabel,
          cell: a1,
          prevValue: prevDisp || '—',
          newValue: valMM.toFixed(2).replace('.', ','),
          action: 'write'
        });
      } else {
        cellWritesByCol[colIdx].push({ rowIdx: rIdx, value: '' });
        if (prevDisp !== '') {
          clearedCount++;
          changesPreview.push({
            month: monthMeta.label,
            code: leaf.code,
            component: leaf.nameRaw || leaf.code,
            metric: metricLabel,
            cell: a1,
            prevValue: prevDisp,
            newValue: '(vacío)',
            action: 'clear'
          });
        }
      }
    }

    monthKeysToSync.forEach(function (mk) {
      var monthMeta = layout.monthsByKey[mk];
      layout.leafRows.forEach(function (leaf) {
        var agg = aggByRowMonth[leaf.rowIdx + '||' + mk] || { matIns: 0, mod: 0 };
        queueCellUpdate(leaf, monthMeta, monthMeta.matCol, 'Mat. e ins.', agg.matIns);
        queueCellUpdate(leaf, monthMeta, monthMeta.modCol, 'MOD', agg.mod);
      });
    });

    // Preparar celda HH MOD del Proyecto -> Real
    var hhRealPreview = null;
    var hhRealValMM = Math.round((totalProjectModRaw / 1000000) * 100) / 100;
    if (updateHhReal) {
      if (!layout.hhRealCell) {
        hhRealPreview = { status: 'not_found', message: 'No se encontró la celda "HH MOD del Proyecto -> Real" en esta pestaña.' };
      } else if (layout.hhRealCell.hasFormula) {
        hhRealPreview = { status: 'skipped_formula', a1: layout.hhRealCell.a1, message: 'La celda ' + layout.hhRealCell.a1 + ' tiene una fórmula y no se modificó.' };
      } else {
        hhRealPreview = {
          status: Math.abs(hhRealValMM) >= 0.01 ? 'write' : 'clear',
          a1: layout.hhRealCell.a1,
          prevValue: layout.hhRealCell.currentDisplay || '—',
          newValue: Math.abs(hhRealValMM) >= 0.01 ? hhRealValMM.toFixed(2).replace('.', ',') : '(vacío)',
          numericValue: Math.abs(hhRealValMM) >= 0.01 ? hhRealValMM : ''
        };
      }
    }

    // Ejecutar escritura real en la hoja si no es vista previa
    if (!dryRun) {
      Object.keys(cellWritesByCol).forEach(function (colKey) {
        var colIdx = Number(colKey);
        var items = cellWritesByCol[colKey].sort(function (a, b) {
          return a.rowIdx - b.rowIdx;
        });

        var runStart = 0;
        while (runStart < items.length) {
          var runEnd = runStart;
          while (runEnd + 1 < items.length && items[runEnd + 1].rowIdx === items[runEnd].rowIdx + 1) {
            runEnd++;
          }
          var startRow1 = items[runStart].rowIdx + 1;
          var numRows = runEnd - runStart + 1;
          var vals2D = [];
          for (var k = runStart; k <= runEnd; k++) {
            vals2D.push([items[k].value]);
          }
          targetSheet.getRange(startRow1, colIdx + 1, numRows, 1).setValues(vals2D);
          runStart = runEnd + 1;
        }
      });

      if (writtenA1s.length > 0) {
        var rangeList = targetSheet.getRangeList(writtenA1s);
        rangeList.setFontColor('#000000');
        rangeList.setFontWeight('bold');
        rangeList.setNumberFormat('#,##0.00');
      }

      if (hhRealPreview && (hhRealPreview.status === 'write' || hhRealPreview.status === 'clear')) {
        var hhRange = targetSheet.getRange(layout.hhRealCell.rowIdx + 1, layout.hhRealCell.colIdx + 1);
        if (hhRealPreview.status === 'write') {
          hhRange.setValue(hhRealPreview.numericValue);
          hhRange.setFontColor('#000000');
          hhRange.setFontWeight('bold');
          hhRange.setNumberFormat('#,##0.00');
        } else {
          hhRange.clearContent();
        }
      }

      SpreadsheetApp.flush();
    }

    var unmatchedItems = Object.keys(unmatchedMap).map(function (k) {
      return {
        monthLabel: unmatchedMap[k].monthLabel,
        code: unmatchedMap[k].code,
        component: unmatchedMap[k].component,
        matInsMM: unmatchedMap[k].matInsMM.toFixed(2).replace('.', ','),
        modMM: unmatchedMap[k].modMM.toFixed(2).replace('.', ',')
      };
    });

    return JSON.stringify({
      ok: true,
      dryRun: dryRun,
      spreadsheetUrl: targetSs.getUrl(),
      targetSheetName: targetSheet.getName(),
      targetSheetGid: targetSheet.getSheetId(),
      monthsSynced: monthKeysToSync.map(function (mk) { return layout.monthsByKey[mk].label; }),
      writtenCount: writtenCount,
      clearedCount: clearedCount,
      skippedFormulaCount: skippedFormulaCount,
      hhRealPreview: hhRealPreview,
      unmatchedItems: unmatchedItems,
      changesPreview: changesPreview
    });
  } catch (err) {
    return JSON.stringify({
      ok: false,
      error: 'Error al sincronizar: ' + err.message
    });
  }
}
