// Punto de entrada. En tu compu levanta el servidor (npm start).
// En Vercel se exporta la app y Vercel se encarga del resto.
import app from './src/app.js';

if (!process.env.VERCEL) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Listo: abrí http://localhost:${port}`));
}

export default app;
