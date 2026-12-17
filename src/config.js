// Configuración central: todas las variables de entorno se leen acá.
import 'dotenv/config';

export const config = {
  clave: process.env.APP_PASSWORD || '',
  cronSecret: process.env.CRON_SECRET || '',

  claude: {
    modelo: process.env.CLAUDE_MODEL || 'claude-haiku-5-5',
  },

  google: {
    sheetId: process.env.SHEET_ID,
    // En Vercel: contenido completo del JSON de la cuenta de servicio
    credencialesJson: process.env.GOOGLE_CREDENTIALS_JSON,
    // En local: ruta al archivo JSON
    credencialesArchivo: process.env.GOOGLE_CREDENTIALS_FILE,
  },

  telegram: {
    token: process.env.TELEGRAM_BOT_TOKEN,
  },

  zonaHoraria: 'America/Argentina/Buenos_Aires',
  diasAviso: 7,
  maxArchivoMB: 4, // Vercel acepta cuerpos de hasta ~4,5 MB
};

export const TIPOS_ARCHIVO = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif'];
