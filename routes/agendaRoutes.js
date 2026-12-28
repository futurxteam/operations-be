const express = require('express');
const agendaController = require('../controllers/agendaController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { PERMISSIONS } = require('../utils/permissions');

const router = express.Router();
router.use(authenticate);

router.get('/', requirePermission(PERMISSIONS.MEETING_VIEW), agendaController.listAgendas);
router.post('/', requirePermission(PERMISSIONS.AGENDA_MANAGE), agendaController.createAgenda);
router.put('/:id', requirePermission(PERMISSIONS.AGENDA_MANAGE), agendaController.updateAgenda);
router.post('/carry-forward', requirePermission(PERMISSIONS.AGENDA_MANAGE), agendaController.carryForwardAgendas);

module.exports = router;
