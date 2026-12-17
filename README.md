# Facturas con IA

Subís la foto o el PDF de una factura en una página web. Claude lee proveedor, CUIT, número, fechas, montos y categoría, y agrega una fila en tu Google Sheet. La página muestra cuánto debés, qué vence esta semana, qué está vencido y en qué categoría se va la plata. Con un botón marcás una factura como pagada.

Si abrís la página sin el servidor corriendo, muestra datos de ejemplo.

## Pasos (unos 15 minutos, reusás lo de Google que ya hiciste)

1. **Activá Google Sheets API** en el mismo proyecto de Google Cloud: buscá "Google Sheets API" (el resultado de marketplace) y tocá Habilitar.
2. **Copiá tu JSON** de la cuenta de servicio a esta carpeta. Puede llamarse `credenciales-google.json` o `credencial-google.json`.
3. **Creá una Google Sheet** vacía en sheets.google.com, por ejemplo "Facturas".
4. **Compartila** (botón Compartir) con el mail de la cuenta de servicio, el que termina en `gserviceaccount.com`, como **Editor**.
5. **Copiá el ID de la planilla**: en la URL, lo que está entre `/d/` y `/edit`.
6. **Sacá una API key de Claude** en console.anthropic.com > API Keys. Hay que cargar un mínimo de crédito; cada factura cuesta menos de un centavo de dólar con Haiku.
7. Copiá `.env.example` como `.env` y completá `ANTHROPIC_API_KEY` y `SHEET_ID`.
8. En la terminal:
   ```bash
   npm install
   npm start
   ```
9. Abrí http://localhost:3000 y subí una factura.

La primera vez crea sola la pestaña "Facturas" con los encabezados.

## Contraseña
La página pide una contraseña. Definila en `.env` con `APP_PASSWORD=lo-que-quieras`. Sin eso, la página no deja entrar.

## Publicarlo en Vercel
1. Subí la carpeta a un repo **privado** de GitHub. El `.gitignore` ya deja afuera el `.env` y el JSON de credenciales: nunca los subas.
2. En vercel.com: Add New > Project > importá el repo. Framework: Other. Sin tocar nada más.
3. Antes de Deploy, en **Environment Variables** agregá:
   - `ANTHROPIC_API_KEY`
   - `SHEET_ID`
   - `APP_PASSWORD`
   - `CLAUDE_MODEL` = `claude-haiku-5-5`
   - `GOOGLE_CREDENTIALS_JSON`: abrí el JSON de credenciales, copiá **todo** su contenido y pegalo como valor.
4. Deploy. Abrí el link, poné la contraseña y subí una factura.

En Vercel los archivos pueden pesar hasta 4 MB.

## Archivos
- `app.js`: lee la factura con Claude, escribe en Google Sheets y pide la contraseña
- `server.js`: lo arranca en tu compu
- `api/index.js` y `vercel.json`: lo hacen andar en Vercel
- `public/index.html`: la página para subir facturas y ver el resumen

## Próximos pasos naturales
- Que entren solas desde un mail (reenviás la factura y se carga).
- Aviso por mail o WhatsApp dos días antes de cada vencimiento.
- Detectar facturas duplicadas por CUIT y número.
