# Facturas IA

**Facturas que se cargan solas.** Le sacás una foto a una factura (o subís el PDF), una IA lee los datos, los guarda en Google Sheets y te avisa por Telegram antes de que algo venza.

Pensado para pymes donde alguien carga facturas a mano en un Excel y, de vez en cuando, se le pasa un vencimiento.

![Panel de facturas](docs/captura.png)

> Las empresas y montos de las capturas son datos de ejemplo inventados.

## Qué hace

- **Carga automática.** Subís la factura en la web o se la mandás al bot de Telegram. Claude extrae proveedor, CUIT, tipo, número, fechas, neto, IVA, total, moneda y categoría.
- **Google Sheets como base de datos.** Cada factura es una fila. El dueño la puede abrir, filtrar o exportar como siempre.
- **Panel de control.** Cuánto hay pendiente, qué vence en los próximos 7 días, qué está vencido y en qué categorías se va la plata. Se puede marcar cada factura como pagada.
- **Avisos por Telegram.** Todos los días a las 8 llega un resumen de lo que vence, si hay algo. También se puede pedir en cualquier momento, desde la web o escribiendo "vencimientos" al bot.
- **Marca lo dudoso.** Si un dato no se lee bien, la factura queda en estado *Revisar* con una nota, en vez de cargar un dato inventado.

## Cómo funciona

```mermaid
flowchart LR
    A[Foto o PDF] -->|Web| S[Servidor en Vercel]
    A -->|Bot de Telegram| S
    S -->|Imagen| C[Claude]
    C -->|Datos estructurados| S
    S -->|Nueva fila| G[(Google Sheets)]
    G -->|Lectura| S
    S --> P[Panel web]
    S -->|Resumen diario| T[Telegram]
```

1. La factura llega por la web o por Telegram (Telegram avisa al servidor mediante un *webhook*).
2. El servidor se la manda a **Claude**, que responde con los datos en un formato fijo (con *tool use* forzado, así la respuesta siempre tiene la misma estructura).
3. El servidor agrega la fila en **Google Sheets** a través de una cuenta de servicio.
4. El panel y los avisos leen siempre de la planilla, así que lo que ves es lo que hay ahí.

## Stack

| Parte | Tecnología |
|---|---|
| Servidor | Node.js + Express |
| Lectura de facturas | Claude (API de Anthropic) |
| Datos | Google Sheets API |
| Bot y avisos | Telegram Bot API |
| Hosting y tarea diaria | Vercel (Functions + Cron) |
| Frontend | HTML, CSS y JavaScript, sin frameworks |

## Estructura

```
├── api/index.js              Entrada de Vercel para las rutas /api
├── public/index.html         Página web (panel y carga de facturas)
├── scripts/generar-pagina.mjs  Mete la página dentro del código (ver abajo)
├── src/
│   ├── app.js                Rutas, contraseña y webhook
│   ├── config.js             Variables de entorno, en un solo lugar
│   ├── claude.js             Lectura de la factura con Claude
│   ├── facturas.js           Flujo: archivo → Claude → planilla
│   ├── sheets.js             Lectura y escritura en Google Sheets
│   ├── avisos.js             Arma el resumen de vencimientos
│   ├── telegram.js           Bot: recibe fotos y manda avisos
│   └── pagina.generada.js    Generado automáticamente, no editar
├── server.js                 Arranque en local
└── vercel.json               Rutas, tiempo máximo y tarea diaria
```

La página se edita en `public/index.html`. `npm start` y cada deploy la copian a `src/pagina.generada.js`, así viaja dentro del código y Vercel siempre la encuentra.

## Seguridad

- **Ninguna clave está en el repositorio.** Viven en `.env` (local) o en las variables de entorno de Vercel. El `.gitignore` deja afuera el `.env` y el JSON de Google.
- **La web pide contraseña** (`APP_PASSWORD`) para cualquier acción: ver, subir o avisar. Sin ella no se puede usar la IA ni gastar créditos.
- **El bot responde a un solo chat.** El primero que le escribe queda registrado como dueño (en la pestaña `Config` de la planilla) y el resto se ignora.
- **Las llamadas automáticas se verifican.** El aviso diario de Vercel y los mensajes de Telegram llegan con `CRON_SECRET`; sin ese valor, el servidor los rechaza.

## Ponerlo a andar

### 1. Google Sheets
1. En [Google Cloud](https://console.cloud.google.com) creá un proyecto y habilitá **Google Sheets API**.
2. Creá una **cuenta de servicio** y bajá su clave en JSON.
3. Creá una planilla y compartila como **Editor** con el mail de la cuenta de servicio (termina en `gserviceaccount.com`).
4. El ID de la planilla es lo que está entre `/d/` y `/edit` en la URL.

### 2. Claude
Creá una API key en [console.anthropic.com](https://console.anthropic.com).

### 3. Telegram
Hablale a **@BotFather**, mandá `/newbot` y guardá el token.

### 4. En local
```bash
cp .env.example .env    # completalo
npm install
npm start               # http://localhost:3000
```

### 5. En Vercel
1. Importá el repo en Vercel.
2. Cargá las variables de entorno de abajo. En lugar del archivo de Google, usá `GOOGLE_CREDENTIALS_JSON` con el contenido completo del JSON.
3. Deploy.
4. Abrí el **dominio fijo** del proyecto (el que aparece en *Domains*, no el link de cada deploy, que está protegido), entrá con la contraseña y tocá **Conectar bot de Telegram**.
5. Mandale "hola" al bot. Desde ahí, le mandás fotos de facturas.

## Variables de entorno

| Variable | Para qué |
|---|---|
| `APP_PASSWORD` | Contraseña de la web |
| `CRON_SECRET` | Verifica el aviso diario y el webhook de Telegram. Solo letras, números, `-` y `_` |
| `ANTHROPIC_API_KEY` | Clave de Claude |
| `CLAUDE_MODEL` | Modelo a usar (por defecto `claude-haiku-5-5`) |
| `SHEET_ID` | ID de la planilla |
| `GOOGLE_CREDENTIALS_FILE` | Local: ruta al JSON de la cuenta de servicio |
| `GOOGLE_CREDENTIALS_JSON` | Vercel: contenido del JSON de la cuenta de servicio |
| `TELEGRAM_BOT_TOKEN` | Token del bot |

## Costos

- Google Sheets API, Telegram y Vercel (plan Hobby): gratis para este uso.
- Claude: se paga por uso. Con Haiku, cada factura cuesta una fracción de centavo de dólar.

## Límites conocidos

- Archivos de hasta 4 MB (límite de Vercel para el cuerpo de la petición).
- El aviso automático corre una vez por día, que es lo que permite el plan gratis de Vercel.
- Pensado para un solo negocio y un solo dueño por instancia.

## Próximos pasos

- Detectar facturas duplicadas (mismo CUIT y número).
- Recibir facturas por mail reenviado.
- Aviso por WhatsApp con la API oficial de Meta.
- Resumen semanal y mensual de gastos por categoría.
