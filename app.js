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
  if (!meta.data.sheets.some((s) => s.properties.title === 'Config')) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId: SHEET_ID,
      requestBody: { requests: [{ addSheet: { properties: { title: 'Config' } } }] } });
  }
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${HOJA}!A1:N1` });
  if (!r.data.values?.length) {
    await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${HOJA}!A1`,
      valueInputOption: 'RAW', requestBody: { values: [COLS] } });
  }
}

// El chat de Telegram del dueño se guarda solo en la pestaña Config de la planilla
async function chatGuardado() {
  await hojaLista();
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: 'Config!A1:B1' });
  const [k, v] = r.data.values?.[0] || [];
  return k === 'telegram_chat' && v ? String(v) : null;
}
async function guardarChat(id) {
  await hojaLista();
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: 'Config!A1',
    valueInputOption: 'RAW', requestBody: { values: [['telegram_chat', String(id)]] } });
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
  // Telegram llama a /api/telegram con el header secreto que le dimos al conectar el bot
  if (cron && req.path === '/telegram' && iguales(String(req.get('x-telegram-bot-api-secret-token') || ''), cron)) return next();
  if (!CLAVE) return res.status(500).json({ error: 'Falta configurar APP_PASSWORD' });
  if (!iguales(String(req.get('x-clave') || ''), CLAVE)) return res.status(401).json({ error: 'Contraseña incorrecta' });
  next();
});
app.get('/api/ping', (_, res) => res.json({ ok: true }));
app.get('/api/config', (_, res) => res.json({ planilla: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit` }));

app.get('/api/facturas', async (_, res) => {
  try { res.json(await leerFacturas()); } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

async function guardarFactura(file) {
  await hojaLista();
  const f = await leerFactura(file);
  const fila = [new Date().toISOString().slice(0, 10), f.proveedor, f.cuit || '', f.tipo || '', f.numero || '',
    f.fecha_emision || '', f.vencimiento || '', f.neto ?? '', f.iva ?? '', f.total, f.moneda, f.categoria,
    f.dudas ? 'Revisar' : 'Pendiente', file.originalname];
  await sheets.spreadsheets.values.append({ spreadsheetId: SHEET_ID, range: `${HOJA}!A1`,
    valueInputOption: 'RAW', requestBody: { values: [fila] } });
  return f;
}

app.post('/api/facturas', subir.single('archivo'), async (req, res) => {
  try {
    if (!req.file || !TIPOS.includes(req.file.mimetype)) return res.status(400).json({ error: 'Subí un PDF o una foto (JPG/PNG) de hasta 4 MB' });
    res.json({ ok: true, factura: await guardarFactura(req.file) });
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
  if (!vencidas.length && !pronto.length) return { hayAlgo: false, texto: `✅ Nada vence en los próximos ${dias} días.`, resumen: `nada vence en los próximos ${dias} días`, total: '$0' };
  const linea = (f) => `• ${f.Proveedor}: ${pesos(f.Total)} (${ddmm(f.Vencimiento)})`;
  const cuando = (f) => { const d = diasHasta(f.Vencimiento); return d === 0 ? 'hoy' : d === 1 ? 'mañana' : `en ${d} días`; };
  let t = '📋 *Facturas por pagar*\n';
  if (pronto.length) t += `\n*Vencen pronto*\n${pronto.map((f) => `${linea(f)} vence ${cuando(f)}`).join('\n')}\n`;
  if (vencidas.length) t += `\n⚠️ *Vencidas*\n${vencidas.map(linea).join('\n')}\n`;
  const total = [...pronto, ...vencidas].reduce((a, f) => a + Number(f.Total || 0), 0);
  t += `\nTotal a cubrir: *${pesos(total)}*`;
  const partes = [];
  if (pronto.length) partes.push(`${pronto.length} ${pronto.length === 1 ? 'factura vence' : 'facturas vencen'} esta semana (la primera: ${pronto[0].Proveedor}, ${cuando(pronto[0])})`);
  if (vencidas.length) partes.push(`${vencidas.length} ${vencidas.length === 1 ? 'está vencida' : 'están vencidas'}`);
  return { hayAlgo: true, texto: t, resumen: partes.join(' y '), total: pesos(total) };
}

async function twilio(params) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token } = process.env;
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64') },
    body: new URLSearchParams(params),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.message || 'Twilio rechazó el mensaje');
  return j.sid;
}

// Primero intenta texto libre. Si el número de Twilio exige plantilla (ContentSid),
// usa la plantilla de TWILIO_CONTENT_SID con {{1}} = resumen y {{2}} = total.
async function mandarWhatsApp(aviso) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_WHATSAPP_FROM: from, AVISO_WHATSAPP_TO: to, TWILIO_CONTENT_SID: plantilla } = process.env;
  if (!sid || !token || !from || !to) throw new Error('Faltan las variables de Twilio');
  const base = { From: `whatsapp:${from.replace('whatsapp:', '')}`, To: `whatsapp:${to.replace('whatsapp:', '')}` };
  try {
    return await twilio({ ...base, Body: aviso.texto });
  } catch (e) {
    if (!plantilla) throw new Error(`${e.message}. Este número pide plantilla: cargá TWILIO_CONTENT_SID en Vercel.`);
    return twilio({ ...base, ContentSid: plantilla, ContentVariables: JSON.stringify({ 1: aviso.resumen, 2: aviso.total }) });
  }
}


// ---------- Aviso por Telegram (gratis) ----------
const escHtml = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
async function telegram(metodo, datos) {
  const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${metodo}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos || {}),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(`Telegram: ${j.description || 'error'}`);
  return j.result;
}
async function mandarTelegram(aviso) {
  const chat = await chatGuardado();
  if (!chat) throw new Error('Primero tocá "Conectar bot de Telegram" y después mandale un hola al bot');
  // *negrita* estilo WhatsApp -> <b>negrita</b>
  const html = escHtml(aviso.texto).replace(/\*([^*\n]+)\*/g, '<b>$1</b>');
  await telegram('sendMessage', { chat_id: chat, text: html, parse_mode: 'HTML' });
  return chat;
}

// GET: lo llama Vercel Cron cada mañana (solo manda si hay algo). POST: el botón de la página (manda siempre).
app.all('/api/avisos', async (req, res) => {
  try {
    const aviso = armarAviso(await leerFacturas());
    if (req.method === 'GET' && !aviso.hayAlgo) return res.json({ ok: true, enviado: false, texto: aviso.texto });
    let canal, chat;
    if (process.env.TELEGRAM_BOT_TOKEN) { chat = await mandarTelegram(aviso); canal = 'Telegram'; }
    else { await mandarWhatsApp(aviso); canal = 'WhatsApp'; }
    res.json({ ok: true, enviado: true, canal, chat, texto: aviso.texto });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// ---------- Bot de Telegram: mandás la foto y se carga ----------
const AYUDA = 'Mandame una foto o un PDF de una factura y la cargo en la planilla 📄\nEscribí "vencimientos" para ver qué vence esta semana.';

app.post('/api/telegram', async (req, res) => {
  const m = req.body?.message;
  const chat = m?.chat?.id;
  try {
    if (!m) return res.sendStatus(200);
    const responder = (text) => telegram('sendMessage', { chat_id: chat, text, parse_mode: 'HTML' });
    // El primer chat que le escribe al bot queda como dueño. Después, solo responde a ese chat
    // (así nadie más gasta tu crédito). Para cambiarlo, borrá la fila de la pestaña Config.
    const dueno = await chatGuardado();
    if (!dueno) {
      await guardarChat(chat);
      await responder('✅ Listo, quedaste registrado. Desde ahora los avisos te llegan acá.\n\n' + escHtml(AYUDA));
      return res.sendStatus(200);
    }
    if (String(chat) !== dueno) return res.sendStatus(200);

    let fileId, mimetype, nombre;
    if (m.photo?.length) { fileId = m.photo[m.photo.length - 1].file_id; mimetype = 'image/jpeg'; nombre = 'foto-telegram.jpg'; }
    else if (m.document) { fileId = m.document.file_id; mimetype = m.document.mime_type; nombre = m.document.file_name || 'archivo'; }

    if (!fileId) {
      const txt = (m.text || '').toLowerCase();
      if (/venc|resumen|debo|pagar/.test(txt)) {
        const aviso = armarAviso(await leerFacturas());
        await responder(escHtml(aviso.texto).replace(/\*([^*\n]+)\*/g, '<b>$1</b>'));
      } else await responder(escHtml(AYUDA));
      return res.sendStatus(200);
    }
    if (!TIPOS.includes(mimetype)) { await responder('Solo leo fotos, imágenes o PDF.'); return res.sendStatus(200); }

    await responder('Leyendo la factura… 🔎');
    const info = await telegram('getFile', { file_id: fileId });
    const r = await fetch(`https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${info.file_path}`);
    if (!r.ok) throw new Error('No pude bajar el archivo de Telegram');
    const f = await guardarFactura({ buffer: Buffer.from(await r.arrayBuffer()), mimetype, originalname: nombre });

    const venc = f.vencimiento ? ddmm(f.vencimiento) : 'no figura';
    await responder([
      '✅ <b>Cargada en la planilla</b>',
      `Proveedor: ${escHtml(f.proveedor || '?')}`,
      `Total: ${f.moneda === 'USD' ? 'US' : ''}${pesos(f.total)}`,
      `Vence: ${venc}`,
      `Categoría: ${escHtml(f.categoria || '')}`,
      f.dudas ? `⚠️ Revisar: ${escHtml(f.dudas)}` : '',
    ].filter(Boolean).join('\n'));
    res.sendStatus(200);
  } catch (e) {
    console.error(e);
    if (chat) await telegram('sendMessage', { chat_id: chat, text: `No pude cargarla: ${e.message}` }).catch(() => {});
    res.sendStatus(200); // 200 igual, así Telegram no reintenta en loop
  }
});

// Botón "Conectar bot de Telegram" de la página: le dice a Telegram adónde mandar los mensajes
app.post('/api/telegram/conectar', async (req, res) => {
  try {
    const falta = ['TELEGRAM_BOT_TOKEN', 'CRON_SECRET'].filter((k) => !process.env[k]);
    if (falta.length) return res.status(400).json({ error: `Falta cargar en Vercel: ${falta.join(', ')}` });
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(process.env.CRON_SECRET)) return res.status(400).json({ error: 'CRON_SECRET solo puede tener letras, números, - y _' });
    const url = `https://${req.get('x-forwarded-host') || req.get('host')}/api/telegram`;
    await telegram('setWebhook', { url, secret_token: process.env.CRON_SECRET, allowed_updates: ['message'], drop_pending_updates: true });
    const chat = await chatGuardado();
    if (chat) await telegram('sendMessage', { chat_id: chat, text: '🤝 Listo, estoy conectado.\n' + AYUDA }).catch(() => {});
    res.json({ ok: true, registrado: Boolean(chat) });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

export default app;
