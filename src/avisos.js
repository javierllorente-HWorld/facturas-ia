// Arma el aviso de vencimientos a partir de las filas de la planilla.
import { config } from './config.js';

export const pesos = (n) => '$' + Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 0 });
export const ddmm = (f) => { const [, m, d] = String(f).split('-'); return `${d}/${m}`; };

const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: config.zonaHoraria }).format(new Date());
const diasHasta = (fecha) => Math.round((Date.parse(fecha) - Date.parse(hoy())) / 864e5);
const cuando = (f) => { const d = diasHasta(f.Vencimiento); return d === 0 ? 'hoy' : d === 1 ? 'mañana' : `en ${d} días`; };

/** Devuelve { hayAlgo, texto } con lo que vence pronto y lo vencido. Las *negritas* se pasan a HTML al enviar. */
export function armarAviso(facturas, dias = config.diasAviso) {
  const pendientes = facturas.filter((f) => f.Estado !== 'Pagada' && /^\d{4}-\d{2}-\d{2}$/.test(String(f.Vencimiento)));
  const vencidas = pendientes.filter((f) => diasHasta(f.Vencimiento) < 0);
  const pronto = pendientes
    .filter((f) => { const d = diasHasta(f.Vencimiento); return d >= 0 && d <= dias; })
    .sort((a, b) => String(a.Vencimiento).localeCompare(String(b.Vencimiento)));

  if (!vencidas.length && !pronto.length) {
    return { hayAlgo: false, texto: `✅ Nada vence en los próximos ${dias} días.` };
  }

  const linea = (f) => `• ${f.Proveedor}: ${pesos(f.Total)} (${ddmm(f.Vencimiento)})`;
  const total = [...pronto, ...vencidas].reduce((a, f) => a + Number(f.Total || 0), 0);

  let texto = '📋 *Facturas por pagar*\n';
  if (pronto.length) texto += `\n*Vencen pronto*\n${pronto.map((f) => `${linea(f)} vence ${cuando(f)}`).join('\n')}\n`;
  if (vencidas.length) texto += `\n⚠️ *Vencidas*\n${vencidas.map(linea).join('\n')}\n`;
  texto += `\nTotal a cubrir: *${pesos(total)}*`;

  return { hayAlgo: true, texto };
}
