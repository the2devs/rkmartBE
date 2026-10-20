const pool = require('../config/db');

exports.getCategories = async (req, res) => {
  const [rows] = await pool.query('SELECT id, name, image FROM categories ORDER BY name');
  return res.json(rows);
};

exports.getProducts = async (req, res) => {
  const { category_id: categoryId, featured, search, q } = req.query;
  const searchTerm = (q || search || '').trim();
  const conditions = [];
  const params = [];
  if (categoryId) { conditions.push('p.category_id = ?'); params.push(categoryId); }
  if (featured === 'true') { conditions.push('p.is_featured = TRUE'); }
  if (searchTerm) {
    conditions.push('(p.name LIKE ? OR p.description LIKE ? OR c.name LIKE ?)');
    params.push(`%${searchTerm}%`, `%${searchTerm}%`, `%${searchTerm}%`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const order = req.query.random === 'true' ? 'RAND()' : 'p.name';
  const [rows] = await pool.query(
    `SELECT p.id, p.category_id, c.name AS category_name, p.name, p.description, p.image, p.is_featured
     FROM products p LEFT JOIN categories c ON c.id = p.category_id ${where} ORDER BY ${order}`, params
  );
  return res.json(rows);
};

exports.getProduct = async (req, res) => {
  const [products] = await pool.query(
    `SELECT p.id, p.category_id, c.name AS category_name, p.name, p.description, p.image, p.is_featured
     FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?`, [req.params.id]
  );
  if (!products.length) return res.status(404).json({ message: 'Product not found' });
  const [variants] = await pool.query(
    'SELECT id, variant_name, price, stock_quantity FROM product_variants WHERE product_id = ? ORDER BY id', [req.params.id]
  );
  return res.json({ ...products[0], variants });
};

exports.searchProducts = async (req, res) => {
  const q = String(req.query.q || req.query.query || req.query.search || '').trim();
  const categoryId = req.query.category_id ? Number(req.query.category_id) : null;
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const sort = req.query.sort || 'relevance';

  const conditions = [];
  const params = [];

  if (q) {
    const pattern = `%${q}%`;
    conditions.push('(p.name LIKE ? OR p.description LIKE ? OR c.name LIKE ? OR pv.variant_name LIKE ?)');
    params.push(pattern, pattern, pattern, pattern);
  }

  if (categoryId) {
    conditions.push('p.category_id = ?');
    params.push(categoryId);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  let orderBy = 'p.name ASC';
  if (sort === 'price-low') {
    orderBy = 'min_price ASC';
  } else if (sort === 'price-high') {
    orderBy = 'min_price DESC';
  } else if (sort === 'featured') {
    orderBy = 'p.is_featured DESC, p.name ASC';
  } else if (q) {
    const prefix = `${q}%`;
    const pattern = `%${q}%`;
    orderBy = `CASE WHEN p.name LIKE ? THEN 1 WHEN p.name LIKE ? THEN 2 WHEN c.name LIKE ? THEN 3 ELSE 4 END, p.name ASC`;
    params.push(prefix, pattern, pattern);
  }

  const querySql = `
    SELECT 
      p.id, 
      p.category_id, 
      c.name AS category_name, 
      p.name, 
      p.description, 
      p.image, 
      p.is_featured,
      MIN(pv.price) AS price,
      MIN(pv.price) AS min_price,
      MAX(pv.price) AS max_price,
      COALESCE(SUM(pv.stock_quantity), 0) AS total_stock
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN product_variants pv ON pv.product_id = p.id
    ${whereClause}
    GROUP BY p.id, p.category_id, c.name, p.name, p.description, p.image, p.is_featured
    ORDER BY ${orderBy}
    LIMIT ? OFFSET ?
  `;

  params.push(limit, offset);

  const [products] = await pool.query(querySql, params);

  if (products.length > 0) {
    const productIds = products.map((p) => p.id);
    const [variants] = await pool.query(
      'SELECT id, product_id, variant_name, price, stock_quantity FROM product_variants WHERE product_id IN (?) ORDER BY price ASC',
      [productIds]
    );

    const variantsByProduct = {};
    for (const v of variants) {
      if (!variantsByProduct[v.product_id]) variantsByProduct[v.product_id] = [];
      variantsByProduct[v.product_id].push(v);
    }

    for (const p of products) {
      p.variants = variantsByProduct[p.id] || [];
      p.options = p.variants.map((v) => v.variant_name);
      p.weight = p.options.length > 0 ? p.options[0] : null;
      p.category = p.category_name;
      if (p.price == null && p.variants.length > 0) {
        p.price = p.variants[0].price;
      }
    }
  }

  return res.json({
    success: true,
    query: q,
    count: products.length,
    products,
  });
};
