// Para correrlo en tu compu: npm start
import app from './app.js';

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Listo: abrí http://localhost:${port}`));
