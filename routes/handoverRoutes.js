const express = require('express');
const handoverController = require('../controllers/handoverController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { PERMISSIONS } = require('../utils/permissions');

const router = express.Router();
router.use(authenticate);
router.use(requirePermission(PERMISSIONS.EMPLOYEE_HANDOVER, PERMISSIONS.EMPLOYEE_MANAGE));

router.get('/', handoverController.listHandovers);
router.get('/preview/:userId', handoverController.previewHandover);
router.post('/', handoverController.executeHandover);

module.exports = router;
