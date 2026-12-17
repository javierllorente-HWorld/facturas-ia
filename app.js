import 'dotenv/config';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import Anthropic from '@anthropic-ai/sdk';
import { google } from 'googleapis';
import PAGINA from './pagina.js';

// ---------- Google Sheets ----------
// Acepta credenciales-google.json o credencial-google.json
// En Vercel: pegá el contenido del JSON en la variable GOOGLE_CREDENTIALS_JSON
const credentials = process.env.GOOGLE_CREDENTIALS_JSON ? JSON.parse(process.env.GOOGLE_CREDENTIALS_JSON) : undefined;
const keyFile = credentials ? undefined : [process.env.GOOGLE_CREDENTIALS_FILE, './credenciales-google.json', './credencial-google.json']
  .find((f) => f && fs.existsSync(f));
const auth = new google.auth.GoogleAuth({ credentials, keyFile, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
const sheets = google.sheets({ version: 'v4', auth });
const SHEET_ID = process.env.SHEET_ID;
const HOJA = 'Facturas';
const COLS = ['Cargada', 'Proveedor', 'CUIT', 'Tipo', 'Número', 'Emisión', 'Vencimiento', 'Neto', 'IVA', 'Total', 'Moneda', 'Categoría', 'Estado', 'Archivo'];

async function prepararHoja() {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  if (!meta.data.sheets.some((s) => s.properties.title === HOJA)) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId: SHEET_ID,
      requestBody: { requests: [{ addSheet: { properties: { title: HOJA } } }] } });
  }
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${HOJA}!A1:N1` });
  if (!r.data.values?.length) {
    await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${HOJA}!A1`,
      valueInputOption: 'RAW', requestBody: { values: [COLS] } });
  }
}

let lista;
const hojaLista = () => (lista ??= prepararHoja().catch((e) => { lista = null; throw e; }));

async function leerFacturas() {
  await hojaLista();
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${HOJA}!A2:N`, valueRenderOption: 'UNFORMATTED_VALUE' });
  return (r.data.values || []).map((v, i) => {
    const o = { fila: i + 2 };
    COLS.forEach((c, j) => (o[c] = v[j] ?? ''));
    return o;
  });
}

// ---------- Claude: leer la factura ----------
const claude = new Anthropic();
const CATEGORIAS = ['Mercadería', 'Servicios', 'Alquiler', 'Impuestos', 'Sueldos', 'Logística', 'Software', 'Otros'];
const HERRAMIENTA = {
  name: 'guardar_factura',
  description: 'Guarda los datos leídos de la factura o comprobante.',
  input_schema: {
    type: 'object',
    properties: {
      proveedor: { type: 'string', description: 'Razón social de quien emite' },
      cuit: { type: 'string', description: 'CUIT del emisor, o vacío' },
      tipo: { type: 'string', description: 'Factura A, B, C, ticket, recibo, etc.' },
      numero: { type: 'string', description: 'Punto de venta y número, ej. 0003-00012345' },
      fecha_emision: { type: 'string', description: 'YYYY-MM-DD' },
      vencimiento: { type: 'string', description: 'YYYY-MM-DD. Si no figura, vacío' },
      neto: { type: 'number' },
      iva: { type: 'number' },
      total: { type: 'number' },
      moneda: { type: 'string', enum: ['ARS', 'USD', 'EUR', 'Otra'] },
      categoria: { type: 'string', enum: CATEGORIAS },
      dudas: { type: 'string', description: 'Qué dato no se leía bien, o vacío' },
    },
    required: ['proveedor', 'total', 'moneda', 'categoria', 'fecha_emision'],
  },
};

async function leerFactura(file) {
  const data = file.buffer.toString('base64');
  const esPdf = file.mimetype === 'application/pdf';
  const adjunto = esPdf
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
    : { type: 'image', source: { type: 'base64', media_type: file.mimetype, data } };
  const r = await claude.messages.create({
    model: process.env.CLAUDE_MODEL || 'claude-haiku-5-5',
    max_tokens: 1000,
    tools: [HERRAMIENTA],
    tool_choice: { type: 'tool', name: 'guardar_factura' },
    messages: [{ role: 'user', content: [adjunto, { type: 'text', text:
      'Leé este comprobante (probablemente argentino) y guardá sus datos. Los montos van como número sin símbolos ni separadores de miles. No inventes datos: si algo no se ve, dejalo vacío y anotalo en "dudas".' }] }],
  });
  return r.content.find((b) => b.type === 'tool_use').input;
}

// ---------- Web ----------
const app = express();
const subir = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024 } }); // Vercel acepta hasta ~4,5 MB
const TIPOS = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif'];
app.use(express.json());
app.get(['/', '/index.html'], (_, res) => res.type('html').send(PAGINA));

// Contraseña: todas las rutas /api piden el header x-clave
const CLAVE = process.env.APP_PASSWORD || '';
const iguales = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
app.use('/api', (req, res, next) => {
  // Vercel Cron llama a /api/avisos con "Authorization: Bearer CRON_SECRET"
  const cron = process.env.CRON_SECRET;
  if (cron && req.path === '/avisos' && iguales(String(req.get('authorization') || ''), `Bearer ${cron}`)) return next();
  if (!CLAVE) return res.status(500).json({ error: 'Falta configurar APP_PASSWORD' });
  if (!iguales(String(req.get('x-clave') || ''), CLAVE)) return res.status(401).json({ error: 'Contraseña incorrecta' });
  next();
});
app.get('/api/ping', (_, res) => res.json({ ok: true }));
app.get('/api/config', (_, res) => res.json({ planilla: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit` }));

app.get('/api/facturas', async (_, res) => {
  try { res.json(await leerFacturas()); } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

app.post('/api/facturas', subir.single('archivo'), async (req, res) => {
  try {
    if (!req.file || !TIPOS.includes(req.file.mimetype)) return res.status(400).json({ error: 'Subí un PDF o una foto (JPG/PNG) de hasta 4 MB' });
    await hojaLista();
    const f = await leerFactura(req.file);
    const fila = [new Date().toISOString().slice(0, 10), f.proveedor, f.cuit || '', f.tipo || '', f.numero || '',
      f.fecha_emision || '', f.vencimiento || '', f.neto ?? '', f.iva ?? '', f.total, f.moneda, f.categoria,
      f.dudas ? 'Revisar' : 'Pendiente', req.file.originalname];
    await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${HOJA}!A1`,
      valueInputOption: 'RAW', requestBody: { values: [fila] } });
    res.json({ ok: true, factura: f });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

app.post('/api/facturas/:fila/estado', async (req, res) => {
  try {
    const fila = Number(req.params.fila);
    const estado = ['Pagada', 'Pendiente', 'Revisar'].includes(req.body.estado) ? req.body.estado : 'Pagada';
    if (!(fila >= 2)) return res.status(400).json({ error: 'Fila inválida' });
    await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${HOJA}!M${fila}`,
      valueInputOption: 'RAW', requestBody: { values: [[estado]] } });
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});


// ---------- Aviso por WhatsApp (Twilio) ----------
const pesos = (n) => '$' + Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 0 });
const hoyAR = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
const diasHasta = (f) => Math.round((Date.parse(f) - Date.parse(hoyAR())) / 864e5);
const ddmm = (f) => { const [, m, d] = String(f).split('-'); return `${d}/${m}`; };

function armarAviso(facturas, dias = 7) {
  const pend = facturas.filter((f) => f.Estado !== 'Pagada' && /^\d{4}-\d{2}-\d{2}$/.test(String(f.Vencimiento)));
  const vencidas = pend.filter((f) => diasHasta(f.Vencimiento) < 0);
  const pronto = pend.filter((f) => { const d = diasHasta(f.Vencimiento); return d >= 0 && d <= dias; })
    .sort((a, b) => String(a.Vencimiento).localeCompare(String(b.Vencimiento)));
  if (!vencidas.length && !pronto.length) return { hayAlgo: false, texto: `✅ Nada vence en los próximos ${dias} días.` };
  const linea = (f) => `• ${f.Proveedor}: ${pesos(f.Total)} (${ddmm(f.Vencimiento)})`;
  const cuando = (f) => { const d = diasHasta(f.Vencimiento); return d === 0 ? 'hoy' : d === 1 ? 'mañana' : `en ${d} días`; };
  let t = '📋 *Facturas por pagar*\n';
  if (pronto.length) t += `\n*Vencen pronto*\n${pronto.map((f) => `${linea(f)} vence ${cuando(f)}`).join('\n')}\n`;
  if (vencidas.length) t += `\n⚠️ *Vencidas*\n${vencidas.map(linea).join('\n')}\n`;
  const total = [...pronto, ...vencidas].reduce((a, f) => a + Number(f.Total || 0), 0);
  t += `\nTotal a cubrir: *${pesos(total)}*`;
  return { hayAlgo: true, texto: t };
}

async function mandarWhatsApp(texto) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_WHATSAPP_FROM: from, AVISO_WHATSAPP_TO: to } = process.env;
  if (!sid || !token || !from || !to) throw new Error('Faltan las variables de Twilio');
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64') },
    body: new URLSearchParams({ From: `whatsapp:${from.replace('whatsapp:', '')}`, To: `whatsapp:${to.replace('whatsapp:', '')}`, Body: texto }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.message || 'Twilio rechazó el mensaje');
  return j.sid;
}

// GET: lo llama Vercel Cron cada mañana (solo manda si hay algo). POST: el botón de la página (manda siempre).
app.all('/api/avisos', async (req, res) => {
  try {
    const aviso = armarAviso(await leerFacturas());
    if (req.method === 'GET' && !aviso.hayAlgo) return res.json({ ok: true, enviado: false, texto: aviso.texto });
    await mandarWhatsApp(aviso.texto);
    res.json({ ok: true, enviado: true, texto: aviso.texto });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

export default app;
