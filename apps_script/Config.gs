/**
 * Config.gs - Lectura centralizada de parámetros desde 00_CONFIG_KPI
 */

const HOJAS_CONSOLIDADOR = {
  CONFIG: "00_CONFIG_KPI",
  RESUMEN: "01_RESUMEN_TRIMESTRAL",
  DETALLE_PROD: "02_DETALLE_OT_PRODUC",
  DETALLE_CALIDAD: "03_DETALLE_CALIDAD",
  ANOMALIAS: "04_ANOMALIAS",
  CIERRES: "99_CIERRES_TRIMESTRALES",
};

/**
 * Lee toda la configuración editable desde la pestaña 00_CONFIG_KPI del libro actual.
 */
function leerConfiguracionKPI() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(HOJAS_CONSOLIDADOR.CONFIG);
  if (!sheet) {
    throw new Error("No se encontró la hoja " + HOJAS_CONSOLIDADOR.CONFIG);
  }

  const data = sheet.getDataRange().getValues();

  const pesos = {
    PRODUCTIVIDAD: 0.35,
    CALIDAD: 0.30,
    ASISTENCIA_PUNTUALIDAD: 0.20,
    EVALUACION_DESEMPENO: 0.15,
  };

  // Bloque 1: Pesos (filas 2 a 5 -> indices 1 a 4, cols A-D)
  for (let i = 1; i <= 4 && i < data.length; i++) {
    const pilar = normStr(data[i][0]);
    const peso = parseNum(data[i][1], 0);
    const estado = normStr(data[i][3]);
    if (pilar && estado === "ACTIVO") {
      pesos[pilar] = peso;
    }
  }

  // Bloque 2: Penalizaciones asistencia (desde fila 10 -> indice 9, cols A-C)
  const asistenciaRules = [];
  for (let i = 9; i < data.length; i++) {
    const cat = normStr(data[i][0]);
    if (!cat) break;
    const pts = parseNum(data[i][1], 0);
    const keywords = String(data[i][2] || "")
      .split(",")
      .map((k) => normStr(k))
      .filter((k) => k !== "");
    asistenciaRules.push({ categoria: cat, puntos: pts, keywords });
  }

  // Bloque 3: Tramos de bono (filas 2 a 5 -> indices 1 a 4, cols F-H -> indices 5 a 7)
  const tramos = [];
  for (let i = 1; i <= 5 && i < data.length; i++) {
    const minStr = data[i][5];
    if (minStr === "" || minStr === null || minStr === undefined) break;
    const minPts = parseNum(minStr, 0);
    const nombre = normStr(data[i][6]);
    const pctBono = parseNum(data[i][7], 0);
    if (nombre) {
      tramos.push({ minPts, nombre, pctBono });
    }
  }
  tramos.sort((a, b) => b.minPts - a.minPts);

  // Bloque 4: Cargos excluidos (desde fila 10 -> indice 9, col F -> indice 5)
  const cargosExcluidos = new Set();
  for (let i = 9; i < 15 && i < data.length; i++) {
    const cargo = normStr(data[i][5]);
    if (!cargo) break;
    cargosExcluidos.add(cargo);
  }

  // Bloque 5: Libros fuente (desde fila 17 -> indice 16, cols F-G -> indices 5-6)
  const librosFuente = {};
  for (let i = 16; i < data.length; i++) {
    const nombreLibro = normStr(data[i][5]);
    const idLibro = String(data[i][6] || "").trim();
    if (!nombreLibro) break;
    if (idLibro) {
      librosFuente[nombreLibro] = idLibro;
    }
  }

  return {
    pesos,
    asistenciaRules,
    tramos,
    cargosExcluidos,
    librosFuente,
  };
}

// --- Utilidades compartidas ---

function normRut(val) {
  if (val === null || val === undefined) return "";
  return String(val).trim().toUpperCase().replace(/[.\-\s]/g, "");
}

function normStr(val) {
  if (val === null || val === undefined) return "";
  return String(val).trim().toUpperCase().replace(/\s+/g, " ");
}

function parseNum(val, def) {
  if (val === null || val === undefined || val === "") return def;
  if (typeof val === "number") return isNaN(val) ? def : val;
  const cleaned = String(val).replace(/[$\s]/g, "").replace(",", ".");
  const n = parseFloat(cleaned);
  return isNaN(n) ? def : n;
}

function parseFecha(val) {
  if (!val) return null;
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val;
  }
  const s = String(val).trim();
  let m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (m) {
    let d = parseInt(m[1], 10);
    let mo = parseInt(m[2], 10) - 1;
    let y = parseInt(m[3], 10);
    if (y < 100) y += 2000;
    const dt = new Date(y, mo, d);
    if (!isNaN(dt.getTime())) return dt;
  }
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) {
    const dt = new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10));
    if (!isNaN(dt.getTime())) return dt;
  }
  return null;
}

function formatIsoDate(dt) {
  if (!dt) return "";
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getTrimestre(dt) {
  if (!dt) return "SIN_FECHA";
  const q = Math.floor(dt.getMonth() / 3) + 1;
  return `${dt.getFullYear()}-Q${q}`;
}

function parseTimeMins(val) {
  if (val === null || val === undefined || val === "") return null;
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.getHours() * 60 + val.getMinutes() + val.getSeconds() / 60;
  }
  const parts = String(val).trim().split(":");
  if (parts.length < 2) return null;
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  const s = parts[2] ? parseInt(parts[2], 10) : 0;
  if (isNaN(h) || isNaN(m) || isNaN(s)) return null;
  return h * 60 + m + s / 60;
}

function roundDec(n, dec) {
  const f = Math.pow(10, dec || 2);
  return Math.round(n * f) / f;
}
