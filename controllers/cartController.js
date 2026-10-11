const pool = require('../config/db');

async function getOrCreateCart(connection, userId) {
  const [rows] = await connection.query('SELECT id FROM carts WHERE user_id = ?', [userId]);
  if (rows.length) return rows[0].id;
  const [result] = await connection.query('INSERT INTO carts (user_id) VALUES (?)', [userId]);
  return result.insertId;
}

exports.getCart = async (req, res) => {
  const [rows] = await pool.query(
    `SELECT ci.id, ci.product_id, ci.variant_id, p.name AS product_name,
            pv.variant_name, pv.price, pv.stock_quantity, ci.quantity,
            (pv.price * ci.quantity) AS subtotal
     FROM carts c JOIN cart_items ci ON ci.cart_id = c.id
     JOIN products p ON p.id = ci.product_id
     JOIN product_variants pv ON pv.id = ci.variant_id
     WHERE c.user_id = ? ORDER BY ci.id`, [req.user.userId]
  );
  return res.json({ items: rows, total: rows.reduce((sum, item) => sum + Number(item.subtotal), 0).toFixed(2) });
};

exports.addItem = async (req, res) => {
  const { product_id: productId, variant_id: variantId, quantity = 1 } = req.body;
  if (!Number.isInteger(Number(productId)) || !Number.isInteger(Number(variantId)) || !Number.isInteger(Number(quantity)) || Number(quantity) < 1) {
    return res.status(400).json({ message: 'Valid product_id, variant_id, and positive quantity are required' });
  }
  const [variants] = await pool.query('SELECT product_id, stock_quantity FROM product_variants WHERE id = ?', [variantId]);
  if (!variants.length || variants[0].product_id !== Number(productId)) return res.status(400).json({ message: 'Product variant is invalid' });
  const connection = await pool.getConnection();
  try {
    const cartId = await getOrCreateCart(connection, req.user.userId);
    const [items] = await connection.query('SELECT id, quantity FROM cart_items WHERE cart_id = ? AND variant_id = ?', [cartId, variantId]);
    const newQuantity = (items[0]?.quantity || 0) + Number(quantity);
    if (newQuantity > variants[0].stock_quantity) return res.status(400).json({ message: 'Insufficient stock' });
    if (items.length) await connection.query('UPDATE cart_items SET quantity = ? WHERE id = ?', [newQuantity, items[0].id]);
    else await connection.query('INSERT INTO cart_items (cart_id, product_id, variant_id, quantity) VALUES (?, ?, ?, ?)', [cartId, productId, variantId, quantity]);
    return res.status(201).json({ message: 'Item added to cart' });
  } finally { connection.release(); }
};

exports.updateItem = async (req, res) => {
  const { cart_item_id: itemId, quantity } = req.body;
  if (!Number.isInteger(Number(itemId)) || !Number.isInteger(Number(quantity)) || Number(quantity) < 1) return res.status(400).json({ message: 'Valid cart_item_id and positive quantity are required' });
  const [rows] = await pool.query(
    `SELECT ci.id, pv.stock_quantity FROM cart_items ci JOIN carts c ON c.id = ci.cart_id
     JOIN product_variants pv ON pv.id = ci.variant_id WHERE ci.id = ? AND c.user_id = ?`, [itemId, req.user.userId]
  );
  if (!rows.length) return res.status(404).json({ message: 'Cart item not found' });
  if (Number(quantity) > rows[0].stock_quantity) return res.status(400).json({ message: 'Insufficient stock' });
  await pool.query('UPDATE cart_items SET quantity = ? WHERE id = ?', [quantity, itemId]);
  return res.json({ message: 'Cart item updated' });
};

exports.removeItem = async (req, res) => {
  const [result] = await pool.query(
    'DELETE ci FROM cart_items ci JOIN carts c ON c.id = ci.cart_id WHERE ci.id = ? AND c.user_id = ?', [req.params.cartItemId, req.user.userId]
  );
  if (!result.affectedRows) return res.status(404).json({ message: 'Cart item not found' });
  return res.json({ message: 'Item removed from cart' });
};

exports.clearCart = async (req, res) => {
  await pool.query('DELETE ci FROM cart_items ci JOIN carts c ON c.id = ci.cart_id WHERE c.user_id = ?', [req.user.userId]);
  return res.json({ message: 'Cart cleared' });
};
