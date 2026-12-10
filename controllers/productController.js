const pool = require('../config/db');

const PRODUCT_FIELDS = `p.id, p.category_id, c.name AS category_name, p.name, p.description, p.image, p.is_featured, p.is_active`;

// Loads variants for a list of products and attaches them (plus convenience price fields).
async function attachVariants(products) {
  if (!products.length) return products;
  const [variants] = await pool.query(
    `SELECT id, product_id, variant_name, price, mrp, stock_quantity FROM product_variants
     WHERE product_id IN (?) ORDER BY price ASC, id ASC`, [products.map((p) => p.id)]
  );
  const byProduct = new Map();
  for (const v of variants) {
    if (!byProduct.has(v.product_id)) byProduct.set(v.product_id, []);
    byProduct.get(v.product_id).push(v);
  }
  for (const p of products) {
    p.variants = byProduct.get(p.id) || [];
    p.options = p.variants.map((v) => v.variant_name);
    p.weight = p.options[0] || null;
    p.category = p.category_name;
    p.price = p.variants.length ? p.variants[0].price : null;
    p.total_stock = p.variants.reduce((sum, v) => sum + v.stock_quantity, 0);
  }
  return products;
}
exports.attachVariants = attachVariants;
exports.PRODUCT_FIELDS = PRODUCT_FIELDS;

exports.getCategories = async (req, res) => {
  const [rows] = await pool.query(
    `SELECT c.id, c.name, c.image, COUNT(p.id) AS product_count
     FROM categories c LEFT JOIN products p ON p.category_id = c.id AND p.is_active = TRUE
     GROUP BY c.id, c.name, c.image ORDER BY c.name`
  );
  return res.json(rows);
};

exports.getProduct = async (req, res) => {
  const [products] = await pool.query(
    `SELECT ${PRODUCT_FIELDS} FROM products p LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.id = ? AND p.is_active = TRUE`, [req.params.id]
  );
  if (!products.length) return res.status(404).json({ message: 'Product not found' });
  return res.json((await attachVariants(products))[0]);
};

// Shared by /products and /search: filter, sort and page active products.
async function listProducts(req, res) {
  const q = String(req.query.q || req.query.query || req.query.search || '').trim();
  const categoryId = Number(req.query.category_id) || null;
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 500);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const sort = req.query.sort || 'relevance';

  const conditions = ['p.is_active = TRUE'];
  const params = [];
  if (q) {
    const pattern = `%${q}%`;
    conditions.push(`(p.name LIKE ? OR p.description LIKE ? OR c.name LIKE ?
      OR EXISTS (SELECT 1 FROM product_variants x WHERE x.product_id = p.id AND x.variant_name LIKE ?))`);
    params.push(pattern, pattern, pattern, pattern);
  }
  if (categoryId) { conditions.push('p.category_id = ?'); params.push(categoryId); }
  if (req.query.featured === 'true') conditions.push('p.is_featured = TRUE');

  let orderBy = 'p.name ASC';
  const orderParams = [];
  if (sort === 'price-low') orderBy = 'agg.min_price ASC, p.name ASC';
  else if (sort === 'price-high') orderBy = 'agg.min_price DESC, p.name ASC';
  else if (sort === 'featured') orderBy = 'p.is_featured DESC, p.name ASC';
  else if (req.query.random === 'true') orderBy = 'RAND()';
  else if (q) {
    orderBy = 'CASE WHEN p.name LIKE ? THEN 1 WHEN p.name LIKE ? THEN 2 WHEN c.name LIKE ? THEN 3 ELSE 4 END, p.name ASC';
    orderParams.push(`${q}%`, `%${q}%`, `%${q}%`);
  }

  const [products] = await pool.query(
    `SELECT ${PRODUCT_FIELDS}, agg.min_price
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN (SELECT product_id, MIN(price) AS min_price FROM product_variants GROUP BY product_id) agg ON agg.product_id = p.id
     WHERE ${conditions.join(' AND ')}
     ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
    [...params, ...orderParams, limit, offset]
  );
  await attachVariants(products);
  return res.json({ success: true, query: q, count: products.length, products });
}

exports.searchProducts = listProducts;
// /products historically returned a bare array; keep that contract.
exports.getProducts = async (req, res) => {
  const original = res.json.bind(res);
  res.json = (body) => original(body.products || body);
  return listProducts(req, res);
};
