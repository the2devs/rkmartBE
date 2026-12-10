// One-command database setup:  npm run setup            (tables + admin account)
//                              npm run setup -- --sample (also loads a demo catalog, only if the shop is empty)
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

async function main() {
  const withSample = process.argv.includes('--sample');
  const adminPhone = process.env.ADMIN_PHONE;
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPhone || !adminPassword || adminPassword.length < 8) {
    throw new Error('Set ADMIN_PHONE and ADMIN_PASSWORD (min 8 characters) in .env first - this is the login for the admin panel.');
  }

  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    multipleStatements: true
  });

  const dbName = process.env.DB_NAME || 'rkmart';
  if (!/^[A-Za-z0-9_]+$/.test(dbName)) throw new Error('DB_NAME may only contain letters, numbers and underscores');
  // schema.sql creates/uses `rkmart`; honour a custom DB_NAME by rewriting that one name.
  const schema = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8').replace(/\brkmart\b/g, dbName);
  await connection.query(schema);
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
      for (const c of catalog.categories) {
        const [r] = await connection.query('INSERT INTO categories (name, image) VALUES (?, ?)', [c.name, c.image]);
        categoryIds[c.name] = r.insertId;
      }
      for (const p of catalog.products) {
        const [r] = await connection.query(
          'INSERT INTO products (category_id, name, description, image, is_featured) VALUES (?, ?, ?, ?, ?)',
          [categoryIds[p.category] || null, p.name, p.description, p.image, p.is_featured]
        );
        for (const v of p.variants) {
          await connection.query(
            'INSERT INTO product_variants (product_id, variant_name, price, mrp, stock_quantity) VALUES (?, ?, ?, ?, ?)',
            [r.insertId, v.variant_name, v.price, v.mrp, v.stock_quantity]
          );
        }
      }
      console.log(`Sample catalog loaded: ${catalog.categories.length} categories, ${catalog.products.length} products.`);
    }
  }
  await connection.end();
}

main().catch((error) => { console.error(error.message); process.exit(1); });
