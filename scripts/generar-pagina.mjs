// Mete public/index.html dentro de src/pagina.generada.js.
// Así la página viaja dentro del código y Vercel siempre la encuentra.
// Se corre solo con `npm start` y en cada deploy (`npm run build`).
import { readFileSync, writeFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
writeFileSync(
  new URL('../src/pagina.generada.js', import.meta.url),
  `// ARCHIVO GENERADO: no editar. La página se edita en public/index.html.\nexport default ${JSON.stringify(html)};\n`,
);
console.log('Página generada en src/pagina.generada.js');
