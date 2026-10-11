const pool = require('../config/db');

exports.getOrders = async (req, res) => {
  const [orders] = await pool.query(
    `SELECT o.id, o.user_id, u.phone, u.name AS user_name, u.email, o.shipping_address,
            o.total_amount, o.status, o.created_at
     FROM orders o JOIN users u ON u.id = o.user_id ORDER BY o.created_at DESC`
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

exports.approveOrder = async (req, res) => {
  const [result] = await pool.query(
    "UPDATE orders SET status = 'approved' WHERE id = ? AND status = 'pending'", [req.params.id]
  );
  if (!result.affectedRows) return res.status(404).json({ message: 'Pending order not found' });
  return res.json({ message: 'Order approved' });
};

exports.rejectOrder = async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.query('SELECT id FROM orders WHERE id = ? AND status = ? FOR UPDATE', [req.params.id, 'pending']);
    if (!orders.length) {
      await connection.rollback();
      return res.status(404).json({ message: 'Pending order not found' });
    }
    const [items] = await connection.query('SELECT variant_id, quantity FROM order_items WHERE order_id = ?', [req.params.id]);
    for (const item of items) {
      await connection.query('UPDATE product_variants SET stock_quantity = stock_quantity + ? WHERE id = ?', [item.quantity, item.variant_id]);
    }
    await connection.query("UPDATE orders SET status = 'rejected' WHERE id = ?", [req.params.id]);
    await connection.commit();
    return res.json({ message: 'Order rejected and stock restored' });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
};
