const pool = require('../config/db');
const { TRANSITIONS, ORDER_STATUSES, ORDER_COLUMNS, attachItems, restoreStock } = require('../lib/orders');
const { attachVariants, PRODUCT_FIELDS } = require('./productController');
const { deleteIfUnused } = require('../lib/imageStore');

function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

/* ------------------------------ dashboard ------------------------------ */

exports.getStats = async (req, res) => {
  const [[orders]] = await pool.query(
    `SELECT
       SUM(status = 'pending') AS pending,
       SUM(status = 'approved') AS approved,
       SUM(status = 'out_for_delivery') AS out_for_delivery,
       SUM(status = 'delivered') AS delivered,
       SUM(status IN ('approved', 'out_for_delivery') AND eta_at < UTC_TIMESTAMP()) AS overdue,
       SUM(DATE(created_at) = UTC_DATE()) AS today_orders,
       COALESCE(SUM(CASE WHEN status = 'delivered' THEN total_amount END), 0) AS total_revenue,
       COALESCE(SUM(CASE WHEN status = 'delivered' AND DATE(created_at) = UTC_DATE() THEN total_amount END), 0) AS today_revenue
     FROM orders`
  );
  const [[products]] = await pool.query('SELECT COUNT(*) AS total, COALESCE(SUM(is_active = FALSE), 0) AS inactive FROM products');
  const [[stock]] = await pool.query(
    `SELECT COUNT(*) AS low_stock FROM product_variants pv JOIN products p ON p.id = pv.product_id
     WHERE p.is_active = TRUE AND pv.stock_quantity <= 5`
  );
  const [[customers]] = await pool.query("SELECT COUNT(*) AS total FROM users WHERE role = 'user'");
  const num = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, Number(v) || 0]));
  return res.json({ orders: num(orders), products: num(products), low_stock: Number(stock.low_stock), customers: Number(customers.total) });
};

/* -------------------------------- orders -------------------------------- */

exports.getOrders = async (req, res) => {
  const conditions = [];
  const params = [];
  const search = String(req.query.q || '').trim();
  if (search) {
    conditions.push('(o.id = ? OR u.phone LIKE ? OR u.name LIKE ?)');
    params.push(Number(search) || 0, `%${search}%`, `%${search}%`);
  }
  const searchWhere = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  // Per-status totals (respecting the search box) for the filter tabs.
  const [countRows] = await pool.query(
    `SELECT o.status, COUNT(*) AS n FROM orders o JOIN users u ON u.id = o.user_id ${searchWhere} GROUP BY o.status`, params
  );
  const counts = Object.fromEntries(ORDER_STATUSES.map((s) => [s, 0]));
  for (const row of countRows) counts[row.status] = Number(row.n);
  counts.all = Object.values(counts).reduce((sum, n) => sum + n, 0);

  const filterParams = [...params];
  const filterConditions = [...conditions];
  if (req.query.status) {
    if (!ORDER_STATUSES.includes(req.query.status)) throw httpError(400, 'Unknown status filter');
    filterConditions.push('o.status = ?');
    filterParams.push(req.query.status);
  }
  const total = req.query.status ? counts[req.query.status] : counts.all;

  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
  const pages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(pages, Math.max(1, parseInt(req.query.page, 10) || 1)); // never past the last page

  const [orders] = await pool.query(
    `SELECT ${ORDER_COLUMNS}, u.phone, u.name AS user_name, u.email
     FROM orders o JOIN users u ON u.id = o.user_id
     ${filterConditions.length ? `WHERE ${filterConditions.join(' AND ')}` : ''}
     ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?`, [...filterParams, limit, (page - 1) * limit]
  );
  return res.json({ orders: await attachItems(orders), total, page, pages, limit, counts });
};

async function changeStatus(orderId, nextStatus, note) {
  if (!ORDER_STATUSES.includes(nextStatus)) throw httpError(400, 'Unknown status');
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.query('SELECT id, status FROM orders WHERE id = ? FOR UPDATE', [orderId]);
    if (!orders.length) throw httpError(404, 'Order not found');
    const current = orders[0].status;
    if (!(TRANSITIONS[current] || []).includes(nextStatus)) {
      throw httpError(409, `An order that is ${current.replace(/_/g, ' ')} cannot be moved to ${nextStatus.replace(/_/g, ' ')}`);
    }
    if (nextStatus === 'rejected') await restoreStock(connection, orderId);
    const stamps = nextStatus === 'approved' ? ', approved_at = UTC_TIMESTAMP()' : nextStatus === 'delivered' ? ', delivered_at = UTC_TIMESTAMP()' : '';
    await connection.query(`UPDATE orders SET status = ?, admin_note = COALESCE(?, admin_note)${stamps} WHERE id = ?`, [nextStatus, note || null, orderId]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

exports.updateOrderStatus = async (req, res) => {
  await changeStatus(Number(req.params.id), req.body.status, req.body.note ? String(req.body.note).slice(0, 255) : null);
  return res.json({ message: `Order marked ${String(req.body.status).replace(/_/g, ' ')}` });
};
exports.approveOrder = async (req, res) => {
  await changeStatus(Number(req.params.id), 'approved');
  return res.json({ message: 'Order approved' });
};
exports.rejectOrder = async (req, res) => {
  await changeStatus(Number(req.params.id), 'rejected', req.body?.note ? String(req.body.note).slice(0, 255) : null);
  return res.json({ message: 'Order rejected and stock restored' });
};

/* ------------------------------- products ------------------------------- */

function cleanVariants(raw) {
  if (!Array.isArray(raw) || !raw.length) throw httpError(400, 'At least one variant (size/pack) with a price is required');
  return raw.map((v) => {
    const name = String(v.variant_name || '').trim();
    const price = Number(v.price);
    const stock = Number(v.stock_quantity ?? 0);
    const mrp = v.mrp === '' || v.mrp == null ? null : Number(v.mrp);
    if (!name) throw httpError(400, 'Every variant needs a name, e.g. "1 kg"');
    if (!Number.isFinite(price) || price < 0) throw httpError(400, `Variant "${name}" needs a valid price`);
    if (!Number.isInteger(stock) || stock < 0) throw httpError(400, `Variant "${name}" needs a whole-number stock`);
    if (mrp !== null && (!Number.isFinite(mrp) || mrp < price)) throw httpError(400, `Variant "${name}": MRP cannot be lower than the selling price`);
    return { id: v.id ? Number(v.id) : null, name, price, mrp, stock };
  });
}

function cleanProduct(body) {
  const name = String(body.name || '').trim();
  if (!name) throw httpError(400, 'Product name is required');
  return {
    name,
    description: body.description ? String(body.description).trim() : null,
    image: body.image ? String(body.image).trim() : null,
    categoryId: body.category_id ? Number(body.category_id) : null,
    isFeatured: Boolean(body.is_featured),
    isActive: body.is_active === undefined ? true : Boolean(body.is_active),
    variants: cleanVariants(body.variants)
  };
}

exports.getProducts = async (req, res) => {
  const [products] = await pool.query(
    `SELECT ${PRODUCT_FIELDS} FROM products p LEFT JOIN categories c ON c.id = p.category_id ORDER BY p.id DESC`
  );
  return res.json(await attachVariants(products));
};

exports.createProduct = async (req, res) => {
  const p = cleanProduct(req.body);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [result] = await connection.query(
      'INSERT INTO products (category_id, name, description, image, is_featured, is_active) VALUES (?, ?, ?, ?, ?, ?)',
      [p.categoryId, p.name, p.description, p.image, p.isFeatured, p.isActive]
    );
    for (const v of p.variants) {
      await connection.query(
        'INSERT INTO product_variants (product_id, variant_name, price, mrp, stock_quantity) VALUES (?, ?, ?, ?, ?)',
        [result.insertId, v.name, v.price, v.mrp, v.stock]
      );
    }
    await connection.commit();
    return res.status(201).json({ message: 'Product created', id: result.insertId });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

exports.updateProduct = async (req, res) => {
  const id = Number(req.params.id);
  const p = cleanProduct(req.body);
  let oldImage = null;
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [[before]] = await connection.query('SELECT image FROM products WHERE id = ?', [id]);
    oldImage = before?.image || null;
    const [result] = await connection.query(
      'UPDATE products SET category_id = ?, name = ?, description = ?, image = ?, is_featured = ?, is_active = ? WHERE id = ?',
      [p.categoryId, p.name, p.description, p.image, p.isFeatured, p.isActive, id]
    );
    if (!result.affectedRows) throw httpError(404, 'Product not found');

    const [existing] = await connection.query('SELECT id FROM product_variants WHERE product_id = ?', [id]);
    const existingIds = new Set(existing.map((v) => v.id));
    const keepIds = new Set();
    for (const v of p.variants) {
      if (v.id && existingIds.has(v.id)) {
        keepIds.add(v.id);
        await connection.query('UPDATE product_variants SET variant_name = ?, price = ?, mrp = ?, stock_quantity = ? WHERE id = ?', [v.name, v.price, v.mrp, v.stock, v.id]);
      } else {
        await connection.query('INSERT INTO product_variants (product_id, variant_name, price, mrp, stock_quantity) VALUES (?, ?, ?, ?, ?)', [id, v.name, v.price, v.mrp, v.stock]);
      }
    }
    // Variants the admin removed: drop them from carts first (foreign key), past orders keep their own snapshot.
    for (const variantId of existingIds) {
      if (keepIds.has(variantId)) continue;
      await connection.query('DELETE FROM cart_items WHERE variant_id = ?', [variantId]);
      await connection.query('DELETE FROM product_variants WHERE id = ?', [variantId]);
    }
    await connection.commit();
    // The photo was replaced or removed: free its storage (kept if another product/category still uses it).
    if (oldImage && oldImage !== p.image) await deleteIfUnused(oldImage);
    return res.json({ message: 'Product updated' });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

exports.deleteProduct = async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [[before]] = await connection.query('SELECT image FROM products WHERE id = ?', [req.params.id]);
    await connection.query('DELETE FROM cart_items WHERE product_id = ?', [req.params.id]);
    const [result] = await connection.query('DELETE FROM products WHERE id = ?', [req.params.id]);
    if (!result.affectedRows) throw httpError(404, 'Product not found');
    await connection.commit();
    if (before?.image) await deleteIfUnused(before.image);
    return res.json({ message: 'Product deleted' });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

/* ------------------------------- categories ------------------------------- */

function cleanCategory(body) {
  const name = String(body.name || '').trim();
  if (!name) throw httpError(400, 'Category name is required');
  return { name, image: body.image ? String(body.image).trim() : null };
}

function duplicateAware(error) {
  if (error.code === 'ER_DUP_ENTRY') throw httpError(409, 'A category with this name already exists');
  throw error;
}

exports.createCategory = async (req, res) => {
  const c = cleanCategory(req.body);
  try {
    const [result] = await pool.query('INSERT INTO categories (name, image) VALUES (?, ?)', [c.name, c.image]);
    return res.status(201).json({ message: 'Category created', id: result.insertId });
  } catch (error) { return duplicateAware(error); }
};

exports.updateCategory = async (req, res) => {
  const c = cleanCategory(req.body);
  try {
    const [[before]] = await pool.query('SELECT image FROM categories WHERE id = ?', [req.params.id]);
    const [result] = await pool.query('UPDATE categories SET name = ?, image = ? WHERE id = ?', [c.name, c.image, req.params.id]);
    if (!result.affectedRows) throw httpError(404, 'Category not found');
    if (before?.image && before.image !== c.image) await deleteIfUnused(before.image);
    return res.json({ message: 'Category updated' });
  } catch (error) { return duplicateAware(error); }
};

exports.deleteCategory = async (req, res) => {
  // Products stay (the foreign key sets their category to empty), they just become uncategorised.
  const [[before]] = await pool.query('SELECT image FROM categories WHERE id = ?', [req.params.id]);
  const [result] = await pool.query('DELETE FROM categories WHERE id = ?', [req.params.id]);
  if (!result.affectedRows) throw httpError(404, 'Category not found');
  if (before?.image) await deleteIfUnused(before.image);
  return res.json({ message: 'Category deleted' });
};

/* -------------------------------- customers -------------------------------- */

exports.getUsers = async (req, res) => {
  const [rows] = await pool.query(
    `SELECT u.id, u.phone, u.name, u.email, u.created_at,
            COUNT(o.id) AS order_count,
            COALESCE(SUM(CASE WHEN o.status = 'delivered' THEN o.total_amount END), 0) AS total_spent
     FROM users u LEFT JOIN orders o ON o.user_id = u.id
     WHERE u.role = 'user' GROUP BY u.id, u.phone, u.name, u.email, u.created_at ORDER BY u.created_at DESC`
  );
  return res.json(rows);
};
