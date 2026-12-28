const express = require('express');
const dashboardController = require('../controllers/dashboardController');
const { authenticate } = require('../middleware/authMiddleware');

const router = express.Router();
router.use(authenticate);

router.get('/organization', dashboardController.getOrganizationDashboard);
router.get('/department/:departmentId', dashboardController.getDepartmentDashboard);
router.get('/my', dashboardController.getMyDashboard);

module.exports = router;
