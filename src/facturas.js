// Flujo principal: archivo -> Claude -> fila nueva en la planilla.
// Lo usan tanto la página web como el bot de Telegram.
import { leerComprobante } from './claude.js';
import { agregarFactura } from './sheets.js';

/** @param {{buffer: Buffer, mimetype: string, originalname: string}} archivo */
export async function cargarFactura(archivo) {
  const f = await leerComprobante(archivo);
  await agregarFactura([
    new Date().toISOString().slice(0, 10),
    f.proveedor, f.cuit || '', f.tipo || '', f.numero || '',
    f.fecha_emision || '', f.vencimiento || '',
    f.neto ?? '', f.iva ?? '', f.total, f.moneda, f.categoria,
    f.dudas ? 'Revisar' : 'Pendiente',
    archivo.originalname,
  ]);
  return f;
}
