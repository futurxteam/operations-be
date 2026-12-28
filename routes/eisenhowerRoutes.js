const express = require('express');
const eisenhowerController = require('../controllers/eisenhowerController');
const { authenticate } = require('../middleware/authMiddleware');

const router = express.Router();
router.use(authenticate);

router.get('/distribution', eisenhowerController.getDistribution);

module.exports = router;
