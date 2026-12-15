require('dotenv').config({ path: require('node:path').resolve(__dirname, '.env') });
const app = require('./app');

const port = Number(process.env.PORT || 3000);
if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET must be set in the environment');
}

app.listen(port, () => console.log(`RK Mart API listening on port ${port}`));
