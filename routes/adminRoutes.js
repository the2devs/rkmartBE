const router = require('express').Router();
const auth = require('../middleware/authMiddleware');
const admin = require('../middleware/adminMiddleware');
const controller = require('../controllers/adminController');
const { exportProducts } = require('../controllers/exportController');
const library = require('../controllers/libraryController');
const { importProducts, importTemplate } = require('../controllers/importController');
const offers = require('../controllers/offerController');
const { uploadImage } = require('../controllers/uploadController');
router.use(auth, admin);

router.get('/stats', controller.getStats);
router.post('/upload', uploadImage);
router.get('/images', library.getImages);
router.post('/images', library.uploadImages);
router.delete('/images/unused', library.deleteUnused);
router.post('/images/cleanup', library.cleanup);
router.delete('/images', library.deleteImage);

router.get('/orders', controller.getOrders);
router.put('/orders/:id/status', controller.updateOrderStatus);
router.put('/orders/:id/approve', controller.approveOrder);
router.put('/orders/:id/reject', controller.rejectOrder);

router.get('/products/export', exportProducts);
router.get('/products/import-template', importTemplate);
router.post('/products/import', importProducts);
router.get('/products', controller.getProducts);
router.post('/products', controller.createProduct);
router.put('/products/:id', controller.updateProduct);
router.delete('/products/:id', controller.deleteProduct);

router.post('/categories', controller.createCategory);
router.put('/categories/:id', controller.updateCategory);
router.delete('/categories/:id', controller.deleteCategory);

router.get('/offers', offers.listOffers);
router.post('/offers', offers.createOffer);
router.put('/offers/:id', offers.updateOffer);
router.delete('/offers/:id', offers.deleteOffer);

router.get('/users', controller.getUsers);
module.exports = router;
