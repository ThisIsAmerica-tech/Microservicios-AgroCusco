require('dotenv').config();
const app = require('./app');

const PORT = process.env.PORT || 8006;
app.listen(PORT, () => {
  console.log(`Servidor de envíos corriendo en el puerto ${PORT}`);
});
