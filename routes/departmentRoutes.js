const express = require('express');
const departmentController = require('../controllers/departmentController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { PERMISSIONS } = require('../utils/permissions');

const router = express.Router();
router.use(authenticate);

router.get('/', departmentController.listDepartments);
router.post('/', requirePermission(PERMISSIONS.DEPARTMENT_MANAGE), departmentController.createDepartment);
router.put('/:id', requirePermission(PERMISSIONS.DEPARTMENT_MANAGE, PERMISSIONS.EISENHOWER_CONFIG), departmentController.updateDepartment);
router.delete('/:id', requirePermission(PERMISSIONS.DEPARTMENT_MANAGE), departmentController.deleteDepartment);
router.get('/:id/employees', departmentController.listDepartmentEmployees);

module.exports = router;
