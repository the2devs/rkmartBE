const router = require('express').Router();
const auth = require('../middleware/authMiddleware');
const controller = require('../controllers/orderController');
router.post('/checkout', auth, controller.checkout);
module.exports = router;
