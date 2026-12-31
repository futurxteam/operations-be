const express = require('express');
const leaveController = require('../controllers/leaveController');
const { authenticate } = require('../middleware/authMiddleware');
const { AppError } = require('../utils/httpUtils');

const router = express.Router();
router.use(authenticate);

function requireLeaveApprover(req, res, next) {
  const isAdmin =
    req.user?.isSystemAdmin ||
    req.userScope === 'ORG' ||
    req.userPermissions?.has('*') ||
    req.userPermissions?.has('organization.manage');
  const isHr = req.user?.employeeType === 'HR';
  if (!isAdmin && !isHr) {
    return next(new AppError('Forbidden: Leave approval is restricted to HR and Administrators', 403));
  }
  return next();
}

// Employee self-service
router.get('/my', leaveController.getMyWorkAndLeave);
router.post('/apply', leaveController.applyLeave);
router.patch('/:id/cancel', leaveController.cancelMyLeave);

// Faculty overtime class self-service
router.post('/overtime/apply', leaveController.applyOvertimeClass);
router.patch('/overtime/:id/cancel', leaveController.cancelOvertimeClass);

// Approval management (HR & Admin)
router.get('/approvals', requireLeaveApprover, leaveController.listLeaveApprovals);
router.patch('/:id/review', requireLeaveApprover, leaveController.reviewLeaveRequest);
router.get('/overtime/approvals', requireLeaveApprover, leaveController.listOvertimeApprovals);
router.patch('/overtime/:id/review', requireLeaveApprover, leaveController.reviewOvertimeClass);

module.exports = router;
