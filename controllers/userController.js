const pool = require('../config/db');

exports.getProfile = async (req, res) => {
  const [users] = await pool.query('SELECT id, phone, name, email, role, created_at FROM users WHERE id = ?', [req.user.userId]);
  if (!users.length) return res.status(404).json({ message: 'User not found' });
  const [addresses] = await pool.query(
    'SELECT id, street, city, state, pincode, is_default FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id', [req.user.userId]
  );
  return res.json({ ...users[0], addresses });
};

exports.addAddress = async (req, res) => {
  const { street, city, state, pincode, is_default: isDefault = false } = req.body;
  if (!street || !city || !state || !pincode) return res.status(400).json({ message: 'street, city, state, and pincode are required' });
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    if (isDefault) await connection.query('UPDATE addresses SET is_default = FALSE WHERE user_id = ?', [req.user.userId]);
    const [result] = await connection.query(
      'INSERT INTO addresses (user_id, street, city, state, pincode, is_default) VALUES (?, ?, ?, ?, ?, ?)',
      [req.user.userId, street, city, state, pincode, Boolean(isDefault)]
    );
    await connection.commit();
    return res.status(201).json({ message: 'Address added', addressId: result.insertId });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
};
