const pool = require('../config/db');

function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

async function withProductIds(offers) {
  if (!offers.length) return offers;
  const [rows] = await pool.query('SELECT offer_id, product_id FROM offer_products WHERE offer_id IN (?)', [offers.map((o) => o.id)]);
  return offers.map((o) => ({ ...o, product_ids: rows.filter((r) => r.offer_id === o.id).map((r) => r.product_id) }));
}

function cleanOffer(body = {}) {
  const title = String(body.title ?? '').trim();
  const badge = String(body.badge ?? '').trim() || "TODAY'S SPECIAL";
  const subtitle = String(body.subtitle ?? '').trim();
  if (!title) throw httpError(400, 'Offer title is required');
  if (title.length > 100) throw httpError(400, 'Title must be 100 characters or fewer');
  if (badge.length > 30) throw httpError(400, 'Badge must be 30 characters or fewer');
  if (subtitle.length > 60) throw httpError(400, 'Sub-text must be 60 characters or fewer');
  const startsAt = new Date(body.starts_at);
  const endsAt = new Date(body.ends_at);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) throw httpError(400, 'Valid start and end date/time are required');
  if (endsAt <= startsAt) throw httpError(400, 'The end time must be after the start time');
  const ids = Array.isArray(body.product_ids) ? body.product_ids.map(Number) : [];
  if (ids.some((n) => !Number.isInteger(n) || n < 1)) throw httpError(400, 'Invalid product selection');
  return { title, badge, subtitle: subtitle || null, startsAt, endsAt, isActive: body.is_active !== false, productIds: [...new Set(ids)] };
}

async function writeOffer(offerId, o, connection) {
  await connection.query('DELETE FROM offer_products WHERE offer_id = ?', [offerId]);
  if (o.productIds.length) {
    await connection.query('INSERT IGNORE INTO offer_products (offer_id, product_id) SELECT ?, id FROM products WHERE id IN (?)', [offerId, o.productIds]);
  }
}

// Public: the one offer that is live right now (or null).
exports.getActiveOffer = async (req, res) => {
  const [rows] = await pool.query(
    `SELECT id, title, badge, subtitle, starts_at, ends_at FROM offers
     WHERE is_active = TRUE AND starts_at <= NOW() AND ends_at > NOW()
     ORDER BY starts_at DESC, id DESC LIMIT 1`
  );
  const [offer] = await withProductIds(rows);
  return res.json({ offer: offer || null });
};

exports.listOffers = async (req, res) => {
  const [rows] = await pool.query('SELECT id, title, badge, subtitle, starts_at, ends_at, is_active, created_at FROM offers ORDER BY starts_at DESC, id DESC');
  return res.json(await withProductIds(rows));
};

exports.createOffer = async (req, res) => {
  const o = cleanOffer(req.body);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [result] = await connection.query(
      'INSERT INTO offers (title, badge, subtitle, starts_at, ends_at, is_active) VALUES (?, ?, ?, ?, ?, ?)',
      [o.title, o.badge, o.subtitle, o.startsAt, o.endsAt, o.isActive]
    );
    await writeOffer(result.insertId, o, connection);
    await connection.commit();
    return res.status(201).json({ message: 'Offer created', id: result.insertId });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

exports.updateOffer = async (req, res) => {
  const o = cleanOffer(req.body);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [result] = await connection.query(
      'UPDATE offers SET title = ?, badge = ?, subtitle = ?, starts_at = ?, ends_at = ?, is_active = ? WHERE id = ?',
      [o.title, o.badge, o.subtitle, o.startsAt, o.endsAt, o.isActive, req.params.id]
    );
    if (!result.affectedRows) throw httpError(404, 'Offer not found');
    await writeOffer(Number(req.params.id), o, connection);
    await connection.commit();
    return res.json({ message: 'Offer updated' });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

exports.deleteOffer = async (req, res) => {
  const [result] = await pool.query('DELETE FROM offers WHERE id = ?', [req.params.id]);
  if (!result.affectedRows) throw httpError(404, 'Offer not found');
  return res.json({ message: 'Offer deleted' });
};
