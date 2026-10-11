const pool = require('../config/db');

exports.checkout = async (req, res) => {
  const { shipping_address: shippingAddress } = req.body;
  if (!shippingAddress || !String(shippingAddress).trim()) return res.status(400).json({ message: 'shipping_address is required' });

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [items] = await connection.query(
      `SELECT ci.product_id, ci.variant_id, ci.quantity, p.name AS product_name,
              pv.variant_name, pv.price, pv.stock_quantity
       FROM carts c JOIN cart_items ci ON ci.cart_id = c.id
       JOIN products p ON p.id = ci.product_id
       JOIN product_variants pv ON pv.id = ci.variant_id
       WHERE c.user_id = ? FOR UPDATE`, [req.user.userId]
    );
    if (!items.length) {
      await connection.rollback();
      return res.status(400).json({ message: 'Cart is empty' });
    }
    const unavailable = items.find((item) => item.quantity > item.stock_quantity);
    if (unavailable) {
      await connection.rollback();
      return res.status(409).json({ message: `Insufficient stock for ${unavailable.product_name} (${unavailable.variant_name})` });
    }
    const total = items.reduce((sum, item) => sum + Number(item.price) * item.quantity, 0);
    const [order] = await connection.query(
      'INSERT INTO orders (user_id, shipping_address, total_amount) VALUES (?, ?, ?)',
      [req.user.userId, shippingAddress, total.toFixed(2)]
    );
    for (const item of items) {
      await connection.query('UPDATE product_variants SET stock_quantity = stock_quantity - ? WHERE id = ?', [item.quantity, item.variant_id]);
      await connection.query(
        `INSERT INTO order_items
         (order_id, product_id, variant_id, product_name_snapshot, variant_name_snapshot, price_snapshot, quantity)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [order.insertId, item.product_id, item.variant_id, item.product_name, item.variant_name, item.price, item.quantity]
      );
    }
    await connection.query(
      'DELETE ci FROM cart_items ci JOIN carts c ON c.id = ci.cart_id WHERE c.user_id = ?', [req.user.userId]
    );
    await connection.commit();
    return res.status(201).json({ message: 'Order placed successfully!', orderId: order.insertId, totalAmount: total.toFixed(2) });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

exports.getUserOrders = async (req, res) => {
  const [orders] = await pool.query(
    'SELECT id, shipping_address, total_amount, status, created_at FROM orders WHERE user_id = ? ORDER BY created_at DESC', [req.user.userId]
  );
  for (const order of orders) {
    const [items] = await pool.query(
      `SELECT product_id, variant_id, product_name_snapshot, variant_name_snapshot, price_snapshot, quantity
       FROM order_items WHERE order_id = ? ORDER BY id`, [order.id]
    );
    order.items = items;
  }
  return res.json(orders);
};
