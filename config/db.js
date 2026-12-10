const mysql = require('mysql2/promise');
require('dotenv').config();

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'rkmart',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  decimalNumbers: true,
  timezone: 'Z'
});

// Keep every connection on UTC so order timestamps (and the 30-minute ETA) are unambiguous.
pool.pool.on('connection', (connection) => connection.query("SET time_zone = '+00:00'"));

module.exports = pool;
