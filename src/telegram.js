// Bot de Telegram: recibe fotos/PDF de facturas y manda los avisos.
import { config, TIPOS_ARCHIVO } from './config.js';
import { chatTelegram, guardarChatTelegram, leerFacturas } from './sheets.js';
import { cargarFactura } from './facturas.js';
import { armarAviso, pesos, ddmm } from './avisos.js';

const AYUDA = 'Mandame una foto o un PDF de una factura y la cargo en la planilla 📄\n'
  + 'Escribí "vencimientos" para ver qué vence esta semana.';

const escHtml = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// *negrita* -> <b>negrita</b>
const aHtml = (t) => escHtml(t).replace(/\*([^*\n]+)\*/g, '<b>$1</b>');

async function api(metodo, datos = {}) {
  const r = await fetch(`https://api.telegram.org/bot${config.telegram.token}/${metodo}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(`Telegram: ${j.description || 'error'}`);
  return j.result;
}

const enviar = (chat, html) => api('sendMessage', { chat_id: chat, text: html, parse_mode: 'HTML' });

/** Manda el aviso de vencimientos al dueño. */
export async function avisarPorTelegram(aviso) {
  const chat = await chatTelegram();
  if (!chat) throw new Error('Primero tocá "Conectar bot de Telegram" y después mandale un hola al bot');
  await enviar(chat, aHtml(aviso.texto));
  return chat;
}

/** Le indica a Telegram la URL pública adonde mandar los mensajes del bot. */
export async function conectarWebhook(urlBase) {
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(config.cronSecret)) {
    throw new Error('CRON_SECRET solo puede tener letras, números, - y _');
  }
  await api('setWebhook', {
    url: `${urlBase}/api/telegram`,
    secret_token: config.cronSecret,
    allowed_updates: ['message'],
    drop_pending_updates: true,
  });
  const chat = await chatTelegram();
  if (chat) await enviar(chat, '🤝 Listo, estoy conectado.\n' + escHtml(AYUDA)).catch(() => {});
  return { registrado: Boolean(chat) };
}

/** Procesa un mensaje que llega por el webhook. */
export async function procesarMensaje(m) {
  const chat = m.chat.id;
  const responder = (html) => enviar(chat, html);

  // El primer chat que le escribe al bot queda como dueño. Después solo responde a ese chat,
  // así nadie más gasta el crédito. Para cambiarlo, borrar la fila de la pestaña Config.
  const dueno = await chatTelegram();
  if (!dueno) {
    await guardarChatTelegram(chat);
    return responder('✅ Listo, quedaste registrado. Desde ahora los avisos te llegan acá.\n\n' + escHtml(AYUDA));
  }
  if (String(chat) !== dueno) return;

  try {
    let archivo;
    if (m.photo?.length) archivo = { id: m.photo.at(-1).file_id, mimetype: 'image/jpeg', nombre: 'foto-telegram.jpg' };
    else if (m.document) archivo = { id: m.document.file_id, mimetype: m.document.mime_type, nombre: m.document.file_name || 'archivo' };

    if (!archivo) {
      const texto = (m.text || '').toLowerCase();
      if (/venc|resumen|debo|pagar/.test(texto)) return responder(aHtml(armarAviso(await leerFacturas()).texto));
      return responder(escHtml(AYUDA));
    }
    if (!TIPOS_ARCHIVO.includes(archivo.mimetype)) return responder('Solo leo fotos, imágenes o PDF.');

    await responder('Leyendo la factura… 🔎');
    const info = await api('getFile', { file_id: archivo.id });
    const r = await fetch(`https://api.telegram.org/file/bot${config.telegram.token}/${info.file_path}`);
    if (!r.ok) throw new Error('No pude bajar el archivo de Telegram');

    const f = await cargarFactura({ buffer: Buffer.from(await r.arrayBuffer()), mimetype: archivo.mimetype, originalname: archivo.nombre });
    await responder([
      '✅ <b>Cargada en la planilla</b>',
      `Proveedor: ${escHtml(f.proveedor || '?')}`,
      `Total: ${f.moneda === 'USD' ? 'US' : ''}${pesos(f.total)}`,
      `Vence: ${f.vencimiento ? ddmm(f.vencimiento) : 'no figura'}`,
      `Categoría: ${escHtml(f.categoria || '')}`,
      f.dudas ? `⚠️ Revisar: ${escHtml(f.dudas)}` : '',
    ].filter(Boolean).join('\n'));
  } catch (e) {
    console.error(e);
    await enviar(chat, escHtml(`No pude cargarla: ${e.message}`)).catch(() => {});
  }
}
