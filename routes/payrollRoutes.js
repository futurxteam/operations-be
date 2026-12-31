const express = require('express');
const payrollController = require('../controllers/payrollController');
const { authenticate } = require('../middleware/authMiddleware');
const { AppError } = require('../utils/httpUtils');

const router = express.Router();
router.use(authenticate);

function requireAdminOrHr(req, res, next) {
  const isAdmin =
    req.user?.isSystemAdmin ||
    req.userScope === 'ORG' ||
    req.userPermissions?.has('*') ||
    req.userPermissions?.has('organization.manage');
  const isHr = req.user?.employeeType === 'HR';
  if (!isAdmin && !isHr) {
    return next(new AppError('Forbidden: Payroll access is restricted to Admin and HR', 403));
  }
  return next();
}

router.use(requireAdminOrHr);

router.get('/summary', payrollController.getPayrollSummary);
router.get('/employee/:userId', payrollController.getEmployeePayrollDetail);
router.put('/employee/:userId/salary', payrollController.updateEmployeeSalary);
router.patch('/employee/:userId/day', payrollController.overrideEmployeeDayStatus);

module.exports = router;
