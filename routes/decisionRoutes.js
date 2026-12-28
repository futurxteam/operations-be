const express = require('express');
const decisionController = require('../controllers/decisionController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { PERMISSIONS } = require('../utils/permissions');

const router = express.Router();
router.use(authenticate);

router.get('/', requirePermission(PERMISSIONS.MEETING_VIEW), decisionController.listDecisions);
router.post('/', requirePermission(PERMISSIONS.DECISION_MANAGE), decisionController.createDecision);
router.post('/:id/generate-tasks', requirePermission(PERMISSIONS.DECISION_MANAGE, PERMISSIONS.TASK_CREATE), decisionController.generateTasksFromDecision);

module.exports = router;
