const express = require('express');
const agendaController = require('../controllers/agendaController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { PERMISSIONS } = require('../utils/permissions');

const router = express.Router();
router.use(authenticate);

router.get('/', requirePermission(PERMISSIONS.MEETING_VIEW), agendaController.listAgendas);
router.post('/suggest', requirePermission(PERMISSIONS.MEETING_VIEW), agendaController.suggestAgenda);
router.post('/:id/approve-suggestion', requirePermission(PERMISSIONS.AGENDA_MANAGE), agendaController.approveSuggestion);
router.post('/:id/reject-suggestion', requirePermission(PERMISSIONS.AGENDA_MANAGE), agendaController.rejectSuggestion);
router.post('/', requirePermission(PERMISSIONS.AGENDA_MANAGE), agendaController.createAgenda);
router.put('/:id', requirePermission(PERMISSIONS.AGENDA_MANAGE), agendaController.updateAgenda);
router.delete('/:id', requirePermission(PERMISSIONS.AGENDA_MANAGE), agendaController.deleteAgenda);
router.post('/carry-forward', requirePermission(PERMISSIONS.AGENDA_MANAGE), agendaController.carryForwardAgendas);

module.exports = router;
