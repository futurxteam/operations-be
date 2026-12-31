const express = require('express');
const userController = require('../controllers/userController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { PERMISSIONS } = require('../utils/permissions');

const router = express.Router();
router.use(authenticate);

router.get('/lms-faculty-lookup', requirePermission(PERMISSIONS.EMPLOYEE_MANAGE), userController.lookupLmsFaculty);
router.get('/sales-lookup', requirePermission(PERMISSIONS.EMPLOYEE_MANAGE), userController.lookupSalesEmployee);
router.get('/biometric-lookup', requirePermission(PERMISSIONS.EMPLOYEE_MANAGE), userController.lookupBiometricPerson);
router.get('/', userController.listUsers);
router.post('/', requirePermission(PERMISSIONS.EMPLOYEE_MANAGE), userController.createUser);
router.put('/:id', requirePermission(PERMISSIONS.EMPLOYEE_MANAGE), userController.updateUser);
router.delete('/:id', requirePermission(PERMISSIONS.EMPLOYEE_MANAGE), userController.deleteUser);

module.exports = router;
