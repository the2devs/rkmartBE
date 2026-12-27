// One-command database setup:  npm run setup            (tables + admin account)
//                              npm run setup -- --sample (also loads a demo catalog, only if the shop is empty)
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

async function ensureColumn(connection, dbName, table, column, definition) {
  const [[{ count }]] = await connection.query(
    `SELECT COUNT(*) AS count FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [dbName, table, column]
  );
  if (Number(count) === 0) {
    await connection.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
  }
}

async function migrateLegacySchema(connection, dbName) {
  const columns = [
    ['categories', 'image', 'VARCHAR(500) NULL'],
    ['products', 'image', 'VARCHAR(500) NULL'],
    ['products', 'is_active', 'BOOLEAN NOT NULL DEFAULT TRUE'],
    ['products', 'created_at', 'TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP'],
    ['product_variants', 'mrp', 'DECIMAL(10,2) NULL'],
    ['orders', 'subtotal', 'DECIMAL(10,2) NOT NULL DEFAULT 0'],
    ['orders', 'delivery_fee', 'DECIMAL(10,2) NOT NULL DEFAULT 0'],
    ['orders', 'handling_fee', 'DECIMAL(10,2) NOT NULL DEFAULT 0'],
    ['orders', 'discount', 'DECIMAL(10,2) NOT NULL DEFAULT 0'],
    ['orders', 'coupon_code', 'VARCHAR(30) NULL'],
    ['orders', 'payment_method', "VARCHAR(20) NOT NULL DEFAULT 'COD'"],
    ['orders', 'admin_note', 'VARCHAR(255) NULL'],
    ['orders', 'eta_at', 'TIMESTAMP NULL'],
    ['orders', 'approved_at', 'TIMESTAMP NULL'],
    ['orders', 'delivered_at', 'TIMESTAMP NULL'],
    ['orders', 'updated_at', 'TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'],
  ];

  for (const [table, column, definition] of columns) {
    await ensureColumn(connection, dbName, table, column, definition);
  }

  await connection.query('ALTER TABLE categories MODIFY COLUMN image VARCHAR(500) NULL');
  await connection.query('ALTER TABLE products MODIFY COLUMN image VARCHAR(500) NULL');

  const [invalidStatuses] = await connection.query(
    `SELECT COUNT(*) AS count FROM orders
     WHERE status NOT IN ('pending', 'approved', 'out_for_delivery', 'delivered', 'rejected', 'cancelled')`
  );
  if (Number(invalidStatuses[0].count) > 0) {
    throw new Error('Cannot migrate orders: the database contains an unrecognized order status.');
  }
  await connection.query(
    `ALTER TABLE orders MODIFY COLUMN status
     ENUM('pending', 'approved', 'out_for_delivery', 'delivered', 'rejected', 'cancelled')
     NOT NULL DEFAULT 'pending'`
  );
}

async function main() {
  const withSample = process.argv.includes('--sample');
  const adminPhone = process.env.ADMIN_PHONE;
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPhone || !adminPassword || adminPassword.length < 8) {
    throw new Error('Set ADMIN_PHONE and ADMIN_PASSWORD (min 8 characters) in .env first - this is the login for the admin panel.');
  }

  const dbName = process.env.DB_NAME || 'rkmart';
  if (!/^[A-Za-z0-9_]+$/.test(dbName)) throw new Error('DB_NAME may only contain letters, numbers and underscores');

  const connectionOptions = {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_SETUP_USER || process.env.DB_USER || 'root',
    password: process.env.DB_SETUP_PASSWORD ?? process.env.DB_PASSWORD ?? '',
    multipleStatements: true,
    connectTimeout: 10000
  };

  // Hosted MySQL usually has the database pre-created. On a fresh server (e.g. Easypanel) it may not
  // exist yet, so create it when missing (needs a user that is allowed to, such as root).
  let connection;
  try {
    connection = await mysql.createConnection({ ...connectionOptions, database: dbName });
  } catch (error) {
    if (error.code !== 'ER_BAD_DB_ERROR') throw error;
    const admin = await mysql.createConnection(connectionOptions);
    await admin.query(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await admin.end();
    console.log(`Created database "${dbName}".`);
    connection = await mysql.createConnection({ ...connectionOptions, database: dbName });
  }

  try {
    const schema = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8')
      .replace(/^\s*CREATE DATABASE IF NOT EXISTS [^;]+;\s*/i, '')
      .replace(/^\s*USE\s+[A-Za-z0-9_]+;\s*/im, '');
    await connection.query(schema);
    await migrateLegacySchema(connection, dbName);
    console.log(`Tables ready in database "${dbName}".`);

    const [admins] = await connection.query('SELECT id FROM users WHERE phone = ?', [adminPhone]);
    const hash = await bcrypt.hash(adminPassword, 12);
    if (admins.length) {
      await connection.query("UPDATE users SET password = ?, role = 'admin' WHERE phone = ?", [hash, adminPhone]);
      console.log(`Admin account ${adminPhone} updated.`);
    } else {
      await connection.query("INSERT INTO users (phone, password, name, role) VALUES (?, ?, 'RK Mart Admin', 'admin')", [adminPhone, hash]);
      console.log(`Admin account ${adminPhone} created.`);
    }

    if (withSample) {
      const [[{ n }]] = await connection.query('SELECT COUNT(*) AS n FROM products');
      if (n > 0) {
        console.log('Products already exist - sample catalog skipped.');
      } else {
        const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, 'sample-catalog.json'), 'utf8'));
        const categoryIds = {};
        for (const category of catalog.categories) {
          const [result] = await connection.query(
            'INSERT INTO categories (name, image) VALUES (?, ?)', [category.name, category.image]
          );
          categoryIds[category.name] = result.insertId;
        }
        for (const product of catalog.products) {
          const [result] = await connection.query(
            'INSERT INTO products (category_id, name, description, image, is_featured) VALUES (?, ?, ?, ?, ?)',
            [categoryIds[product.category] || null, product.name, product.description, product.image, product.is_featured]
          );
          for (const variant of product.variants) {
            await connection.query(
              'INSERT INTO product_variants (product_id, variant_name, price, mrp, stock_quantity) VALUES (?, ?, ?, ?, ?)',
              [result.insertId, variant.variant_name, variant.price, variant.mrp, variant.stock_quantity]
            );
          }
        }
        console.log(`Sample catalog loaded: ${catalog.categories.length} categories, ${catalog.products.length} products.`);
      }
    }
  } finally {
    await connection.end();
  }
}

main().catch((error) => { console.error(error.message); process.exit(1); });
