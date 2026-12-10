const pool = require('../config/db');

// Allowed admin transitions. Anything not listed is rejected.
const TRANSITIONS = {
  pending: ['approved', 'rejected'],
  approved: ['out_for_delivery', 'rejected'],
  out_for_delivery: ['delivered'],
  delivered: [],
  rejected: [],
  cancelled: []
};
const ORDER_STATUSES = Object.keys(TRANSITIONS);

const ORDER_COLUMNS = `o.id, o.user_id, o.shipping_address, o.subtotal, o.delivery_fee, o.handling_fee,
  o.discount, o.coupon_code, o.total_amount, o.payment_method, o.status, o.admin_note,
  o.eta_at, o.approved_at, o.delivered_at, o.created_at, o.updated_at`;

async function attachItems(orders) {
  if (!orders.length) return orders;
  const [items] = await pool.query(
    `SELECT order_id, product_id, variant_id, product_name_snapshot, variant_name_snapshot, price_snapshot, quantity
     FROM order_items WHERE order_id IN (?) ORDER BY id`, [orders.map((o) => o.id)]
  );
  const byOrder = new Map();
  for (const item of items) {
    if (!byOrder.has(item.order_id)) byOrder.set(item.order_id, []);
    byOrder.get(item.order_id).push(item);
  }
  for (const order of orders) order.items = byOrder.get(order.id) || [];
  return orders;
}

// Puts reserved stock back. Must run inside the caller's transaction.
async function restoreStock(connection, orderId) {
  const [items] = await connection.query('SELECT variant_id, quantity FROM order_items WHERE order_id = ?', [orderId]);
  for (const item of items) {
    await connection.query('UPDATE product_variants SET stock_quantity = stock_quantity + ? WHERE id = ?', [item.quantity, item.variant_id]);
  }
}

module.exports = { TRANSITIONS, ORDER_STATUSES, ORDER_COLUMNS, attachItems, restoreStock };
