/**
 * ETL.gs - Motor de consolidación de KPIs desde los 3 libros fuente hacia 900_KPI_OPERACIONES
 */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("KPI Operaciones")
    .addItem("Sincronizar Datos Ahora (ETL)", "ejecutarETL")
    .addItem("Instalar Trigger Diario (06:00 AM)", "instalarTriggerDiario")
    .addToUi();
}

/**
 * Crea un trigger diario automático a las 06:00 AM (borra triggers duplicados previos).
 */
function instalarTriggerDiario() {
  const triggers = ScriptApp.getProjectTriggers();
  for (const t of triggers) {
    if (t.getHandlerFunction() === "ejecutarETL") {
      ScriptApp.deleteTrigger(t);
    }
  }
  ScriptApp.newTrigger("ejecutarETL")
    .timeBased()
    .everyDays(1)
    .atHour(6)
    .create();

  try {
    SpreadsheetApp.getUi().alert("Trigger diario configurado correctamente para las 06:00 AM.");
  } catch (e) {
    // Si se ejecuta desde el editor sin UI activa
  }
}

function leerHojaComoObjetos(spreadsheetId, nombreHoja) {
  const ss = SpreadsheetApp.openById(spreadsheetId);
  const sheet = ss.getSheetByName(nombreHoja);
  if (!sheet) {
    throw new Error(`No se encontró la hoja "${nombreHoja}" en el libro ${spreadsheetId}`);
  }
  const rows = sheet.getDataRange().getValues();
  if (!rows || rows.length === 0) return [];
  const headers = rows[0].map((h) => String(h || "").trim());
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r.some((c) => String(c || "").trim() !== "")) continue;
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      if (headers[j]) obj[headers[j]] = r[j];
    }
    out.push(obj);
  }
  return out;
}

/**
 * Ejecuta el ETL completo y actualiza las hojas consolidadas.
 */
function ejecutarETL() {
  const cfg = leerConfiguracionKPI();
  const idProceso = cfg.librosFuente["410_PROCESO"];
  const idEquipos = cfg.librosFuente["800_EQUIPOS"];
  const idTrabajador = cfg.librosFuente["700_TRABAJADOR"];

  if (!idProceso || !idEquipos || !idTrabajador) {
    throw new Error("Faltan IDs de libros fuente en 00_CONFIG_KPI (bloque LIBROS FUENTE).");
  }

  // 1. Extracción en bloque
  const trabajadoresRaw = leerHojaComoObjetos(idTrabajador, "700_TRABAJADOR");
  const permisosRaw = leerHojaComoObjetos(idTrabajador, "710_SOLICITUD_PERMISO");
  const evalRaw = leerHojaComoObjetos(idEquipos, "850_EVALUACION_DESEMPEÑO");
  const hhRaw = leerHojaComoObjetos(idProceso, "402_DETALLE_OT_HH");
  const compRaw = leerHojaComoObjetos(idProceso, "412_COMPONENTES");
  const calidadRaw = leerHojaComoObjetos(idProceso, "450_CHECKLIST_CALIDAD");
  const fallasRaw = leerHojaComoObjetos(idProceso, "451_FALLAS_CALIDAD");

  // 2. Maestro de trabajadores activos de producción directa
  const trabajadores = {};
  for (const t of trabajadoresRaw) {
    const rut = normRut(t["RUT_TRABAJADOR"]);
    if (!rut) continue;
    const orden = normStr(t["ORDEN_APP"]);
    const cargo = normStr(t["CARGO_TRABAJADOR"]);
    const sup = normStr(t["SUPERVISION"]);
    if (orden === "ACTIVO" && sup !== "YES" && !cfg.cargosExcluidos.has(cargo)) {
      trabajadores[rut] = {
        rut,
        nombre: normStr(t["NOMBRE_TRABAJADOR"]),
        cargo,
        estacion: normStr(t["ESTACION_TRABAJO"]),
      };
    }
  }

  const hoyStr = formatIsoDate(new Date());
  const anomalias = [];

  // 3. Catálogo de componentes + FACTOR_COMPLEJIDAD
  const compMap = {};
  for (const c of compRaw) {
    const cid = normStr(c["ID_COMPONENTE"]);
    if (!cid) continue;
    const rawFactor = c["FACTOR_COMPLEJIDAD"];
    let factor = parseNum(rawFactor, null);
    if (factor === null || factor <= 0) {
      factor = 1.0;
      if (rawFactor !== undefined && rawFactor !== "") {
        anomalias.push([hoyStr, "GLOBAL", "412_COMPONENTES", "FACTOR_COMPLEJIDAD_INVALIDO", cid, "", `Valor inválido "${rawFactor}", se usó 1.0`, "INFORMATIVO"]);
      }
    }
    compMap[cid] = {
      componente: normStr(c["COMPONENTE"]),
      categoria: normStr(c["CATEGORIA_COMPONENTE"]),
      factor,
    };
  }

  // 4. Catálogo de fallas
  const fallasCat = {};
  for (const f of fallasRaw) {
    const fid = normStr(f["ID_FALLA"]);
    if (fid) {
      fallasCat[fid] = {
        tipo: normStr(f["TIPO_FALLA"]),
        proceso: normStr(f["PROCESO"]),
      };
    }
  }

  // 5. Agrupar HH por (rut, fecha) y prorratear intervalos solapados (sweep-line)
  const hhByWorkerDay = {};
  hhRaw.forEach((row, idx) => {
    const rut = normRut(row["ID_MAESTRO"]);
    if (!trabajadores[rut]) return;
    const dt = parseFecha(row["FECHA_HH"]);
    const t1 = parseTimeMins(row["HORA_INICIO"]);
    const t2 = parseTimeMins(row["HORA_FIN"]);
    const cantOrig = parseNum(row["CANT_HORAS"], 0);

    if (!dt) {
      anomalias.push([hoyStr, "SIN_FECHA", "402_DETALLE_OT_HH", "FECHA_INVALIDA", String(row["ID_DETALLE_OT_HH"] || ""), rut, `Fecha inválida: ${row["FECHA_HH"]}`, "PENDIENTE"]);
      return;
    }

    const iso = formatIsoDate(dt);
    const key = `${rut}|${iso}`;
    if (!hhByWorkerDay[key]) hhByWorkerDay[key] = { rut, dt, iso, items: [] };

    if (t1 !== null && t2 !== null && t2 > t1) {
      hhByWorkerDay[key].items.push({ idx, row, t1, t2, cantOrig });
    } else {
      hhByWorkerDay[key].items.push({ idx, row, t1: null, t2: null, cantOrig });
      if (cantOrig > 0) {
        anomalias.push([hoyStr, getTrimestre(dt), "402_DETALLE_OT_HH", "HORARIO_INCOMPLETO", String(row["ID_DETALLE_OT_HH"] || ""), rut, `Sin HORA_INICIO/FIN válida, se usa CANT_HORAS=${cantOrig}`, "INFORMATIVO"]);
      }
    }
  });

  const detalleProd = [];
  const prodAgg = {}; // `${q}|${rut}` -> { hh, hhRepro, hhPond }
  const otProcHh = {}; // `${q}|${idOt}|${proc}` -> { rut: hh }

  for (const key of Object.keys(hhByWorkerDay)) {
    const { rut, dt, iso, items } = hhByWorkerDay[key];
    const q = getTrimestre(dt);
    const timed = items.filter((it) => it.t1 !== null);
    const untimed = items.filter((it) => it.t1 === null);

    const prorated = {};
    if (timed.length > 0) {
      const ptsSet = new Set();
      for (const it of timed) {
        ptsSet.add(it.t1);
        ptsSet.add(it.t2);
        prorated[it.idx] = 0;
      }
      const pts = Array.from(ptsSet).sort((a, b) => a - b);
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (b <= a) continue;
        const active = timed.filter((it) => it.t1 <= a && it.t2 >= b);
        if (active.length > 0) {
          const share = ((b - a) / 60) / active.length;
          for (const it of active) prorated[it.idx] += share;
        }
      }
    }
    for (const it of untimed) {
      prorated[it.idx] = it.cantOrig;
    }

    for (const it of items) {
      const hhPror = roundDec(prorated[it.idx], 4);
      const idOt = normStr(it.row["ID_OT"]);
      const idProc = normStr(it.row["ID_PROCESO"]);
      const descProc = normStr(it.row["DESCRIPCION_PROCESO"]);
      const idComp = normStr(it.row["ID_COMPONENTE"]);
      const catComp = compMap[idComp] ? compMap[idComp].categoria : normStr(it.row["CATEGORIA_COMPONENTE"]);
      const factor = compMap[idComp] ? compMap[idComp].factor : 1.0;
      const motivoRep = normStr(it.row["MOTIVO_REPROCESO"]);
      const esRepro = motivoRep !== "" ? "SI" : "NO";

      detalleProd.push([
        q, rut, trabajadores[rut].nombre, iso,
        idOt, idProc, descProc, idComp, catComp, factor,
        roundDec(it.cantOrig, 2), hhPror, esRepro, motivoRep
      ]);

      const pk = `${q}|${rut}`;
      if (!prodAgg[pk]) prodAgg[pk] = { hh: 0, hhRepro: 0, hhPond: 0 };
      prodAgg[pk].hh += hhPror;
      if (esRepro === "SI") {
        prodAgg[pk].hhRepro += hhPror;
      } else {
        prodAgg[pk].hhPond += hhPror * factor;
      }

      if (idOt && descProc) {
        const opk = `${q}|${idOt}|${descProc}`;
        if (!otProcHh[opk]) otProcHh[opk] = {};
        otProcHh[opk][rut] = (otProcHh[opk][rut] || 0) + hhPror;
      }
    }
  }

  // 6. Calidad desde 450_CHECKLIST_CALIDAD (acotada por PROCESO de 451_FALLAS_CALIDAD)
  const detalleCalidad = [];
  const calAgg = {};
  for (const row of calidadRaw) {
    const idDet = normStr(row["ID_DET_CHECK_CAL1"]);
    const idOt = normStr(row["ID_OT"]);
    const dt = parseFecha(row["FECHA_INSPECCION"]);
    const q = getTrimestre(dt);
    const iso = dt ? formatIsoDate(dt) : "";

    for (const etapa of ["1", "2", "3"]) {
      const estado = normStr(row["ESTADO E" + etapa]);
      const desv = normStr(row["DESVIACIÓN E" + etapa]);
      if (estado === "NO APROBADO" || (desv && fallasCat[desv])) {
        const fInfo = fallasCat[desv] || { tipo: desv || "NO ESPECIFICADA", proceso: "" };
        const proc = fInfo.proceso;
        const workersHh = otProcHh[`${q}|${idOt}|${proc}`] || {};
        const totalHh = Object.values(workersHh).reduce((a, b) => a + b, 0);

        if (totalHh <= 0) {
          anomalias.push([
            hoyStr, q, "450_CHECKLIST_CALIDAD", "FALLA_SIN_HH_PROCESO",
            idDet, idOt, `Etapa E${etapa}, Falla ${desv} (${proc}): sin HH imputadas en 402_DETALLE_OT_HH para esa OT+Proceso en ${q}`, "PENDIENTE"
          ]);
        } else {
          for (const rut of Object.keys(workersHh)) {
            const hhW = workersHh[rut];
            const peso = hhW / totalHh;
            const ck = `${q}|${rut}`;
            calAgg[ck] = (calAgg[ck] || 0) + peso;
            detalleCalidad.push([
              q, idDet, idOt, iso, `E${etapa}`, desv, fInfo.tipo, proc,
              rut, trabajadores[rut].nombre, roundDec(hhW, 2), roundDec(totalHh, 2), roundDec(peso, 4)
            ]);
          }
        }
      }
    }
  }

  // 7. Asistencia y puntualidad desde 710_SOLICITUD_PERMISO
  const asistAgg = {};
  const rulePts = {};
  for (const r of cfg.asistenciaRules) rulePts[r.categoria] = r.puntos;

  for (const row of permisosRaw) {
    const rut = normRut(row["TRABAJADOR"]);
    if (!trabajadores[rut]) continue;
    const dt = parseFecha(row["FECHA_INICIO"]);
    if (!dt) continue;
    const q = getTrimestre(dt);
    const ak = `${q}|${rut}`;
    if (!asistAgg[ak]) asistAgg[ak] = { fallas: 0, atrasos: 0, permSg: 0, descuento: 0 };

    const motivo = normStr(row["MOTIVO"]);
    let matchedCat = null;
    for (const rule of cfg.asistenciaRules) {
      if (rule.keywords.some((kw) => motivo.includes(kw))) {
        matchedCat = rule.categoria;
        break;
      }
    }
    if (!matchedCat || matchedCat === "VACACIONES") continue;
    if (matchedCat === "FALLA") asistAgg[ak].fallas += 1;
    else if (matchedCat === "ATRASO") asistAgg[ak].atrasos += 1;
    else if (matchedCat === "PERMISO_SIN_GOCE") asistAgg[ak].permSg += 1;
    asistAgg[ak].descuento += rulePts[matchedCat] || 0;
  }

  // 8. Evaluación de desempeño desde 850_EVALUACION_DESEMPEÑO
  const evalAgg = {};
  for (const row of evalRaw) {
    const rut = normRut(row["ID_EVALUADO"]);
    if (!trabajadores[rut]) continue;
    const dt = parseFecha(row["FECHA_EVALUACION"]);
    if (!dt) continue;
    const q = getTrimestre(dt);
    const nota = parseNum(row["NOTA_EVALUACION"], null);
    if (nota !== null) {
      const ek = `${q}|${rut}`;
      if (!evalAgg[ek]) evalAgg[ek] = [];
      evalAgg[ek].push(nota);
    }
  }

  // 9. Consolidación trimestral
  const trimSet = new Set();
  for (const k of [...Object.keys(prodAgg), ...Object.keys(evalAgg), ...Object.keys(asistAgg)]) {
    const q = k.split("|")[0];
    if (q !== "SIN_FECHA") trimSet.add(q);
  }
  const trimestres = Array.from(trimSet).sort();

  const wProd = cfg.pesos["PRODUCTIVIDAD"] || 0.35;
  const wCal = cfg.pesos["CALIDAD"] || 0.30;
  const wAsist = cfg.pesos["ASISTENCIA_PUNTUALIDAD"] || 0.20;
  const wDes = cfg.pesos["EVALUACION_DESEMPENO"] || 0.15;

  const resumen = [];
  const sortedWorkers = Object.values(trabajadores).sort((a, b) => a.nombre.localeCompare(b.nombre));

  for (const q of trimestres) {
    const hhVals = sortedWorkers
      .map((w) => (prodAgg[`${q}|${w.rut}`] ? prodAgg[`${q}|${w.rut}`].hhPond : 0))
      .filter((v) => v > 0);
    const avgProd = hhVals.length > 0 ? hhVals.reduce((a, b) => a + b, 0) / hhVals.length : 1.0;

    for (const w of sortedWorkers) {
      const rut = w.rut;
      const p = prodAgg[`${q}|${rut}`] || { hh: 0, hhRepro: 0, hhPond: 0 };
      const fallasPond = calAgg[`${q}|${rut}`] || 0;
      const a = asistAgg[`${q}|${rut}`] || { fallas: 0, atrasos: 0, permSg: 0, descuento: 0 };
      const notas = evalAgg[`${q}|${rut}`] || [];

      if (p.hh === 0 && notas.length === 0 && a.fallas + a.atrasos + a.permSg === 0) continue;

      let scoreProd = 0;
      if (p.hh > 0) {
        const ratioProd = avgProd > 0 ? Math.min(1.15, p.hhPond / avgProd) : 1.0;
        const pctRepro = p.hhRepro / p.hh;
        scoreProd = Math.max(0, Math.min(100, ratioProd * 90 * (1 - pctRepro)));
      }

      const scoreCal = Math.max(0, 100 - fallasPond * 20);
      const scoreAsist = Math.max(0, 100 - a.descuento);

      let notaProm = "";
      let scoreDes = 0;
      if (notas.length > 0) {
        notaProm = notas.reduce((x, y) => x + y, 0) / notas.length;
        scoreDes = Math.max(0, Math.min(100, (notaProm / 7) * 100));
      } else if (p.hh > 0) {
        anomalias.push([hoyStr, q, "850_EVALUACION_DESEMPEÑO", "SIN_EVALUACION_TRIMESTRAL", "", rut, `${w.nombre}: operario activo con ${roundDec(p.hh, 1)} HH en ${q} sin evaluación`, "PENDIENTE"]);
      }

      const kpiFinal = scoreProd * wProd + scoreCal * wCal + scoreAsist * wAsist + scoreDes * wDes;

      let tramo = "BAJO_META";
      let pctBono = 0;
      for (const tr of cfg.tramos) {
        if (kpiFinal >= tr.minPts) {
          tramo = tr.nombre;
          pctBono = tr.pctBono;
          break;
        }
      }

      const brechas = [];
      if (scoreProd < 75) brechas.push("PRODUCTIVIDAD");
      if (fallasPond > 0) brechas.push("CALIDAD");
      if (a.descuento > 0) brechas.push("ASISTENCIA");
      if (notaProm !== "" && notaProm < 5.0) brechas.push("EVALUACION");

      resumen.push([
        q, rut, w.nombre, w.cargo, w.estacion,
        roundDec(p.hh, 2), roundDec(p.hhRepro, 2), roundDec(scoreProd, 1),
        roundDec(fallasPond, 2), roundDec(scoreCal, 1),
        a.fallas, a.atrasos, a.permSg, roundDec(scoreAsist, 1),
        notaProm !== "" ? roundDec(notaProm, 2) : "", roundDec(scoreDes, 1),
        roundDec(kpiFinal, 1), tramo, pctBono,
        brechas.length > 0 ? brechas.join(", ") : "SIN BRECHAS", hoyStr
      ]);
    }
  }

  // 10. Escritura atómica en el consolidador
  const ssDest = SpreadsheetApp.getActiveSpreadsheet();
  escribirTabla(ssDest, HOJAS_CONSOLIDADOR.RESUMEN, resumen);
  escribirTabla(ssDest, HOJAS_CONSOLIDADOR.DETALLE_PROD, detalleProd);
  escribirTabla(ssDest, HOJAS_CONSOLIDADOR.DETALLE_CALIDAD, detalleCalidad);
  escribirTabla(ssDest, HOJAS_CONSOLIDADOR.ANOMALIAS, anomalias);

  return {
    resumenCount: resumen.length,
    prodCount: detalleProd.length,
    calidadCount: detalleCalidad.length,
    anomaliasCount: anomalias.length,
    fecha: hoyStr,
  };
}

function escribirTabla(ss, nombreHoja, filas) {
  const sheet = ss.getSheetByName(nombreHoja);
  if (!sheet) return;
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow > 1 && lastCol > 0) {
    sheet.getRange(2, 1, lastRow - 1, lastCol).clearContent();
  }
  if (filas && filas.length > 0) {
    sheet.getRange(2, 1, filas.length, filas[0].length).setValues(filas);
  }
}
