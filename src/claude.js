// Claude lee la foto o el PDF y devuelve los datos estructurados.
// Se fuerza el uso de una herramienta para que la respuesta siempre tenga el mismo formato.
import Anthropic from '@anthropic-ai/sdk';
import { config } from './config.js';

const cliente = new Anthropic();

export const CATEGORIAS = ['Mercadería', 'Servicios', 'Alquiler', 'Impuestos', 'Sueldos', 'Logística', 'Software', 'Otros'];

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

const INSTRUCCION = 'Leé este comprobante (probablemente argentino) y guardá sus datos. '
  + 'Los montos van como número sin símbolos ni separadores de miles. '
  + 'No inventes datos: si algo no se ve, dejalo vacío y anotalo en "dudas".';

/** @param {{buffer: Buffer, mimetype: string}} archivo */
export async function leerComprobante(archivo) {
  const data = archivo.buffer.toString('base64');
  const adjunto = archivo.mimetype === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
    : { type: 'image', source: { type: 'base64', media_type: archivo.mimetype, data } };

  const r = await cliente.messages.create({
    model: config.claude.modelo,
    max_tokens: 1000,
    tools: [HERRAMIENTA],
    tool_choice: { type: 'tool', name: HERRAMIENTA.name },
    messages: [{ role: 'user', content: [adjunto, { type: 'text', text: INSTRUCCION }] }],
  });
  return r.content.find((b) => b.type === 'tool_use').input;
}
