const router = require('express').Router();
const auth = require('../middleware/authMiddleware');
const user = require('../controllers/userController');
const orders = require('../controllers/orderController');
router.use(auth);
router.get('/profile', user.getProfile);
router.post('/address', user.addAddress);
router.get('/orders', orders.getUserOrders);
module.exports = router;
