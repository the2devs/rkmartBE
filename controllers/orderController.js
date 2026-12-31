const pool = require('../config/db');
const store = require('../config/store');
const { ORDER_COLUMNS, attachItems, restoreStock } = require('../lib/orders');

function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

// Merges duplicate variants and validates quantities.
function normaliseItems(rawItems) {
  const merged = new Map();
  for (const raw of rawItems) {
    const variantId = Number(raw.variant_id);
    const quantity = Number(raw.quantity);
    if (!Number.isInteger(variantId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      throw httpError(400, 'Each item needs a valid variant_id and a quantity between 1 and 99');
    }
    merged.set(variantId, (merged.get(variantId) || 0) + quantity);
  }
  return [...merged].map(([variant_id, quantity]) => ({ variant_id, quantity }));
}

exports.checkout = async (req, res) => {
  const { shipping_address: shippingAddress, items: bodyItems, coupon_code: couponCode } = req.body;
  if (!shippingAddress || !String(shippingAddress).trim()) throw httpError(400, 'shipping_address is required');

  let coupon = null;
  if (couponCode) {
    if (!Object.keys(store.COUPONS).length) throw httpError(400, 'Coupons are not available right now. Please remove the coupon and place your order again.');
    coupon = store.COUPONS[String(couponCode).trim().toUpperCase()];
    if (!coupon) throw httpError(400, 'Invalid coupon code');
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    // Items come from the request when provided (the web cart), otherwise from the saved server cart.
    let requested;
    if (Array.isArray(bodyItems)) {
      requested = normaliseItems(bodyItems);
    } else {
      const [cartRows] = await connection.query(
        `SELECT ci.variant_id, ci.quantity FROM carts c JOIN cart_items ci ON ci.cart_id = c.id WHERE c.user_id = ?`,
        [req.user.userId]
      );
      requested = normaliseItems(cartRows);
    }
    if (!requested.length) throw httpError(400, 'Cart is empty');

    // Lock the variant rows so two simultaneous orders cannot oversell the same stock.
    const [variants] = await connection.query(
      `SELECT pv.id, pv.product_id, pv.variant_name, pv.price, pv.stock_quantity, p.name AS product_name, p.is_active
       FROM product_variants pv JOIN products p ON p.id = pv.product_id
       WHERE pv.id IN (?) FOR UPDATE`, [requested.map((i) => i.variant_id)]
    );
    const byId = new Map(variants.map((v) => [v.id, v]));

    let subtotal = 0;
    for (const item of requested) {
      const variant = byId.get(item.variant_id);
      if (!variant || !variant.is_active) throw httpError(409, 'An item in your cart is no longer available. Please refresh your cart.');
      if (item.quantity > variant.stock_quantity) {
        throw httpError(409, `Only ${variant.stock_quantity} left of ${variant.product_name} (${variant.variant_name})`);
      }
      subtotal += Number(variant.price) * item.quantity;
    }

    const deliveryFee = subtotal >= store.FREE_DELIVERY_THRESHOLD ? 0 : store.DELIVERY_FEE;
    const handlingFee = store.HANDLING_FEE;
    const discount = coupon ? Math.min(coupon.discount, subtotal) : 0;
    const total = subtotal + deliveryFee + handlingFee - discount;
    const etaAt = new Date(Date.now() + store.DELIVERY_PROMISE_MINUTES * 60 * 1000);

    const [order] = await connection.query(
      `INSERT INTO orders (user_id, shipping_address, subtotal, delivery_fee, handling_fee, discount, coupon_code, total_amount, eta_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.user.userId, String(shippingAddress).trim(), subtotal, deliveryFee, handlingFee, discount, coupon ? String(couponCode).trim().toUpperCase() : null, total, etaAt]
    );

    for (const item of requested) {
      const variant = byId.get(item.variant_id);
      await connection.query('UPDATE product_variants SET stock_quantity = stock_quantity - ? WHERE id = ?', [item.quantity, variant.id]);
      await connection.query(
        `INSERT INTO order_items (order_id, product_id, variant_id, product_name_snapshot, variant_name_snapshot, price_snapshot, quantity)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [order.insertId, variant.product_id, variant.id, variant.product_name, variant.variant_name, variant.price, item.quantity]
      );
    }
    await connection.query('DELETE ci FROM cart_items ci JOIN carts c ON c.id = ci.cart_id WHERE c.user_id = ?', [req.user.userId]);
    await connection.commit();

    return res.status(201).json({
      message: 'Order placed successfully!',
      orderId: order.insertId,
      totalAmount: total,
      etaAt,
      deliveryPromiseMinutes: store.DELIVERY_PROMISE_MINUTES
    });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

exports.getUserOrders = async (req, res) => {
  const [orders] = await pool.query(
    `SELECT ${ORDER_COLUMNS} FROM orders o WHERE o.user_id = ? ORDER BY o.created_at DESC, o.id DESC`, [req.user.userId]
  );
  return res.json(await attachItems(orders));
};

exports.getUserOrder = async (req, res) => {
  const [orders] = await pool.query(`SELECT ${ORDER_COLUMNS} FROM orders o WHERE o.id = ? AND o.user_id = ?`, [req.params.id, req.user.userId]);
  if (!orders.length) throw httpError(404, 'Order not found');
  return res.json((await attachItems(orders))[0]);
};

// Customers may cancel only while the admin has not approved the order yet.
exports.cancelOrder = async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.query('SELECT id, status FROM orders WHERE id = ? AND user_id = ? FOR UPDATE', [req.params.id, req.user.userId]);
    if (!orders.length) throw httpError(404, 'Order not found');
    if (orders[0].status !== 'pending') throw httpError(409, 'This order has already been processed and can no longer be cancelled');
    await restoreStock(connection, orders[0].id);
    await connection.query("UPDATE orders SET status = 'cancelled' WHERE id = ?", [orders[0].id]);
    await connection.commit();
    return res.json({ message: 'Order cancelled' });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};
