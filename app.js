const express = require('express');
const path = require('path');
const { UPLOAD_DIR } = require('./controllers/uploadController');
const cors = require('cors');
const authRoutes = require('./routes/authRoutes');
const productRoutes = require('./routes/productRoutes');
const cartRoutes = require('./routes/cartRoutes');
const userRoutes = require('./routes/userRoutes');
const orderRoutes = require('./routes/orderRoutes');
const adminRoutes = require('./routes/adminRoutes');
const errorMiddleware = require('./middleware/errorMiddleware');

const app = express();
app.use(cors());
app.use(express.json());
// Uploaded product/category images. nosniff + a fixed extension list keeps them from being run as pages/scripts.
// The image library keeps human-readable names that can be replaced, so it must not be cached as 'immutable'.
app.use('/uploads/library', express.static(path.join(UPLOAD_DIR, 'library'), { maxAge: 0, etag: true, index: false, setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff') }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '30d', immutable: true, index: false, setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff') }));
app.get('/api/health', (req, res) => res.json({ status: 'ok', service: 'RK Mart API' }));
app.use('/api/auth', authRoutes);
app.use('/api', productRoutes);
app.use('/api/cart', cartRoutes);
app.use('/api/user', userRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/admin', adminRoutes);
app.use((req, res) => res.status(404).json({ message: 'Route not found' }));
app.use(errorMiddleware);

module.exports = app;
