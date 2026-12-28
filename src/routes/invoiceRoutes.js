const express = require('express');
const router = express.Router();
const {
  getConfig,
  getStatus,
  emitirFactura,
  getInvoices,
  getInvoice,
} = require('../controllers/invoiceController');
const { protect, admin } = require('../middlewares/auth');

router.get('/config', protect, admin, getConfig);
router.get('/status', protect, admin, getStatus);
router.get('/', protect, admin, getInvoices);
router.get('/:id', protect, admin, getInvoice);
router.post('/', protect, admin, emitirFactura);

module.exports = router;
