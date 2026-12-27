const mysql = require('mysql2/promise');
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'rkmart',
  waitForConnections: true,
  connectionLimit: 10,
  connectTimeout: 10000,
  queueLimit: 0,
  decimalNumbers: true,
  timezone: 'Z'
});

// Keep every connection on UTC so order timestamps (and the 30-minute ETA) are unambiguous.
pool.pool.on('connection', (connection) => connection.query("SET time_zone = '+00:00'"));

module.exports = pool;
