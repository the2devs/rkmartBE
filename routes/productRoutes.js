const router = require('express').Router();
const controller = require('../controllers/productController');
router.get('/offers/active', require('../controllers/offerController').getActiveOffer);
router.get('/categories', controller.getCategories);
router.get('/search', controller.searchProducts);
router.get('/products/search', controller.searchProducts);
router.get('/products', controller.getProducts);
router.get('/products/:id', controller.getProduct);
module.exports = router;
