const express = require('express');
const roleController = require('../controllers/roleController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { PERMISSIONS } = require('../utils/permissions');

const router = express.Router();
router.use(authenticate);

router.get('/permissions', roleController.listPermissions);
router.get('/', roleController.listRoles);
router.post('/', requirePermission(PERMISSIONS.ROLE_MANAGE), roleController.createRole);
router.put('/:id', requirePermission(PERMISSIONS.ROLE_MANAGE), roleController.updateRole);

module.exports = router;
