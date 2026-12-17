// Google Sheets: la planilla es la base de datos.
//   Pestaña "Facturas": una fila por comprobante.
//   Pestaña "Config":   datos internos (por ahora, el chat de Telegram del dueño).
import fs from 'node:fs';
import { google } from 'googleapis';
import { config } from './config.js';

const { sheetId, credencialesJson, credencialesArchivo } = config.google;

const credentials = credencialesJson ? JSON.parse(credencialesJson) : undefined;
const keyFile = credentials
  ? undefined
  : [credencialesArchivo, './credenciales-google.json', './credencial-google.json'].find((f) => f && fs.existsSync(f));

const auth = new google.auth.GoogleAuth({ credentials, keyFile, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
const api = google.sheets({ version: 'v4', auth }).spreadsheets;

const HOJA = 'Facturas';
const CONFIG = 'Config';
export const COLUMNAS = ['Cargada', 'Proveedor', 'CUIT', 'Tipo', 'Número', 'Emisión', 'Vencimiento',
  'Neto', 'IVA', 'Total', 'Moneda', 'Categoría', 'Estado', 'Archivo'];
const COL_ESTADO = 'M';

export const urlPlanilla = () => `https://docs.google.com/spreadsheets/d/${sheetId}/edit`;

// Crea las pestañas y encabezados la primera vez. Se ejecuta una sola vez por instancia.
async function preparar() {
  const meta = await api.get({ spreadsheetId: sheetId });
  const existentes = meta.data.sheets.map((s) => s.properties.title);
  const faltan = [HOJA, CONFIG].filter((t) => !existentes.includes(t));
  if (faltan.length) {
    await api.batchUpdate({ spreadsheetId: sheetId,
      requestBody: { requests: faltan.map((title) => ({ addSheet: { properties: { title } } })) } });
  }
  const r = await api.values.get({ spreadsheetId: sheetId, range: `${HOJA}!A1:N1` });
  if (!r.data.values?.length) {
    await api.values.update({ spreadsheetId: sheetId, range: `${HOJA}!A1`,
      valueInputOption: 'RAW', requestBody: { values: [COLUMNAS] } });
  }
}
let preparada;
const lista = () => (preparada ??= preparar().catch((e) => { preparada = null; throw e; }));

export async function leerFacturas() {
  await lista();
  const r = await api.values.get({ spreadsheetId: sheetId, range: `${HOJA}!A2:N`, valueRenderOption: 'UNFORMATTED_VALUE' });
  return (r.data.values || []).map((v, i) => {
    const fila = { fila: i + 2 };
    COLUMNAS.forEach((c, j) => (fila[c] = v[j] ?? ''));
    return fila;
  });
}

export async function agregarFactura(valores) {
  await lista();
  await api.values.append({ spreadsheetId: sheetId, range: `${HOJA}!A1`,
    valueInputOption: 'RAW', requestBody: { values: [valores] } });
}

export async function cambiarEstado(fila, estado) {
  await api.values.update({ spreadsheetId: sheetId, range: `${HOJA}!${COL_ESTADO}${fila}`,
    valueInputOption: 'RAW', requestBody: { values: [[estado]] } });
}

export async function chatTelegram() {
  await lista();
  const r = await api.values.get({ spreadsheetId: sheetId, range: `${CONFIG}!A1:B1` });
  const [clave, valor] = r.data.values?.[0] || [];
  return clave === 'telegram_chat' && valor ? String(valor) : null;
}

export async function guardarChatTelegram(id) {
  await lista();
  await api.values.update({ spreadsheetId: sheetId, range: `${CONFIG}!A1`,
    valueInputOption: 'RAW', requestBody: { values: [['telegram_chat', String(id)]] } });
}
