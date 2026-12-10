const router = require('express').Router();
const auth = require('../middleware/authMiddleware');
const controller = require('../controllers/orderController');
router.use(auth);
router.post('/checkout', controller.checkout);
router.get('/', controller.getUserOrders);
router.get('/:id', controller.getUserOrder);
router.put('/:id/cancel', controller.cancelOrder);
module.exports = router;
