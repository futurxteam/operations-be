const express = require('express');
const taskController = require('../controllers/taskController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { PERMISSIONS } = require('../utils/permissions');

const router = express.Router();
router.use(authenticate);

router.get('/', taskController.listTasks);
router.get('/:id', taskController.getTaskById);
router.post('/', requirePermission(PERMISSIONS.TASK_CREATE), taskController.createTask);
router.put('/:id', requirePermission(PERMISSIONS.TASK_CREATE, PERMISSIONS.TASK_ASSIGN), taskController.updateTask);
router.post('/:id/updates', requirePermission(PERMISSIONS.TASK_UPDATE, PERMISSIONS.TASK_CREATE), taskController.addTaskUpdate);
router.post('/:id/submit-review', requirePermission(PERMISSIONS.TASK_UPDATE, PERMISSIONS.TASK_CREATE), taskController.submitForReview);
router.post('/:id/reviews', requirePermission(PERMISSIONS.TASK_VERIFY), taskController.reviewTask);
router.post('/:id/reopen', requirePermission(PERMISSIONS.TASK_VERIFY, PERMISSIONS.TASK_ASSIGN), taskController.reopenTask);
router.post('/:id/dependencies', requirePermission(PERMISSIONS.TASK_CREATE, PERMISSIONS.TASK_ASSIGN), taskController.addDependency);

module.exports = router;
