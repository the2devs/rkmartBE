const pool = require('../config/db');

exports.getCategories = async (req, res) => {
  const [rows] = await pool.query('SELECT id, name, image FROM categories ORDER BY name');
  return res.json(rows);
};

exports.getProducts = async (req, res) => {
  const { category_id: categoryId, featured } = req.query;
  const conditions = [];
  const params = [];
  if (categoryId) { conditions.push('p.category_id = ?'); params.push(categoryId); }
  if (featured === 'true') { conditions.push('p.is_featured = TRUE'); }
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
