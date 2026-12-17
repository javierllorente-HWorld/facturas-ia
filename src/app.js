// Servidor web (Express): página, API y webhook del bot.
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { config, TIPOS_ARCHIVO } from './config.js';
import { leerFacturas, cambiarEstado, urlPlanilla } from './sheets.js';
import { cargarFactura } from './facturas.js';
import { armarAviso } from './avisos.js';
import { avisarPorTelegram, conectarWebhook, procesarMensaje } from './telegram.js';
import PAGINA from './pagina.generada.js';

const app = express();
const subir = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxArchivoMB * 1024 * 1024 } });
app.use(express.json());

const ok = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
};

// ---------- Página ----------
app.get(['/', '/index.html'], (_, res) => res.type('html').send(PAGINA));

// ---------- Seguridad ----------
// Todas las rutas /api piden la contraseña (header x-clave), salvo dos llamadas automáticas:
//   - Vercel Cron  -> /api/avisos    con "Authorization: Bearer CRON_SECRET"
//   - Telegram     -> /api/telegram  con el header secreto que se le dio al conectar el bot
const iguales = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
app.use('/api', (req, res, next) => {
  const secreto = config.cronSecret;
  if (secreto && req.path === '/avisos' && iguales(req.get('authorization') || '', `Bearer ${secreto}`)) return next();
  if (secreto && req.path === '/telegram' && iguales(req.get('x-telegram-bot-api-secret-token') || '', secreto)) return next();
  if (!config.clave) return res.status(500).json({ error: 'Falta configurar APP_PASSWORD' });
  if (!iguales(req.get('x-clave') || '', config.clave)) return res.status(401).json({ error: 'Contraseña incorrecta' });
  next();
});

// ---------- API ----------
app.get('/api/ping', (_, res) => res.json({ ok: true }));
app.get('/api/config', (_, res) => res.json({ planilla: urlPlanilla() }));

app.get('/api/facturas', ok(async (_, res) => res.json(await leerFacturas())));

app.post('/api/facturas', subir.single('archivo'), ok(async (req, res) => {
  if (!req.file || !TIPOS_ARCHIVO.includes(req.file.mimetype)) {
    return res.status(400).json({ error: `Subí un PDF o una foto (JPG/PNG) de hasta ${config.maxArchivoMB} MB` });
  }
  res.json({ ok: true, factura: await cargarFactura(req.file) });
}));

app.post('/api/facturas/:fila/estado', ok(async (req, res) => {
  const fila = Number(req.params.fila);
  if (!(fila >= 2)) return res.status(400).json({ error: 'Fila inválida' });
  const estado = ['Pagada', 'Pendiente', 'Revisar'].includes(req.body.estado) ? req.body.estado : 'Pagada';
  await cambiarEstado(fila, estado);
  res.json({ ok: true });
}));

// GET: Vercel Cron cada mañana (solo manda si hay algo). POST: botón "Mandarme el aviso" (manda siempre).
app.all('/api/avisos', ok(async (req, res) => {
  const aviso = armarAviso(await leerFacturas());
  if (req.method === 'GET' && !aviso.hayAlgo) return res.json({ ok: true, enviado: false, texto: aviso.texto });
  await avisarPorTelegram(aviso);
  res.json({ ok: true, enviado: true, canal: 'Telegram', texto: aviso.texto });
}));

// ---------- Bot de Telegram ----------
app.post('/api/telegram', async (req, res) => {
  const m = req.body?.message;
  if (m) await procesarMensaje(m).catch((e) => console.error(e));
  res.sendStatus(200); // siempre 200, así Telegram no reintenta en loop
});

app.post('/api/telegram/conectar', ok(async (req, res) => {
  const falta = [['TELEGRAM_BOT_TOKEN', config.telegram.token], ['CRON_SECRET', config.cronSecret]].filter(([, v]) => !v).map(([k]) => k);
  if (falta.length) return res.status(400).json({ error: `Falta cargar en Vercel: ${falta.join(', ')}` });
  const host = req.get('x-forwarded-host') || req.get('host');
  res.json({ ok: true, ...(await conectarWebhook(`https://${host}`)) });
}));

export default app;
