require('dotenv').config({ path: require('node:path').resolve(__dirname, '.env') });
const app = require('./app');
const pool = require('./config/db');

const port = Number(process.env.PORT || 3000);
if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET must be set in the environment');
}

app.listen(port, () => console.log(`RK Mart API listening on port ${port}`));

// Say clearly at startup if the database cannot be reached (wrong host, firewall, IP allow-list...).
pool.query('SELECT 1')
  .then(() => console.log(`Database connected (${process.env.DB_HOST || 'localhost'}:${process.env.DB_PORT || 3306})`))
  .catch((error) => console.error(
    `\n!! Cannot reach MySQL at ${process.env.DB_HOST || 'localhost'}:${process.env.DB_PORT || 3306} (${error.code || error.message}).\n` +
    '   Check DB_HOST / DB_PORT / DB_USER / DB_PASSWORD / DB_NAME, and that this machine is allowed to connect.\n'
  ));
