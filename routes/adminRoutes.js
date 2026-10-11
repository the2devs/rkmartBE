const router = require('express').Router();
const auth = require('../middleware/authMiddleware');
const admin = require('../middleware/adminMiddleware');
const controller = require('../controllers/adminController');
router.use(auth, admin);
router.get('/orders', controller.getOrders);
router.put('/orders/:id/approve', controller.approveOrder);
router.put('/orders/:id/reject', controller.rejectOrder);
module.exports = router;
