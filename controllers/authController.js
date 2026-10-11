const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');

function createToken(user) {
  return jwt.sign({ userId: user.id, role: user.role }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d'
  });
}

exports.register = async (req, res) => {
  const { phone, password, name = null, email = null } = req.body;
  if (!phone || !password) return res.status(400).json({ message: 'Phone and password are required' });
  if (String(phone).length > 15 || String(password).length < 6) {
    return res.status(400).json({ message: 'Phone must be at most 15 characters and password at least 6 characters' });
  }

  const [existing] = await pool.query('SELECT id FROM users WHERE phone = ?', [phone]);
  if (existing.length) return res.status(409).json({ message: 'Phone number is already registered' });

  const hash = await bcrypt.hash(password, 12);
  const [result] = await pool.query(
    'INSERT INTO users (phone, password, name, email) VALUES (?, ?, ?, ?)',
    [phone, hash, name, email]
  );
  const user = { id: result.insertId, role: 'user' };
  return res.status(201).json({ message: 'Registration successful', token: createToken(user), user: { id: user.id, phone, name, email, role: user.role } });
};

exports.login = async (req, res) => {
  const { phone, password } = req.body;
  if (!phone || !password) return res.status(400).json({ message: 'Phone and password are required' });
  const [rows] = await pool.query('SELECT id, phone, password, name, email, role FROM users WHERE phone = ?', [phone]);
  if (!rows.length || !(await bcrypt.compare(password, rows[0].password))) {
    return res.status(401).json({ message: 'Invalid phone or password' });
  }
  const user = rows[0];
  return res.json({ token: createToken(user), user: { id: user.id, phone: user.phone, name: user.name, email: user.email, role: user.role } });
};
