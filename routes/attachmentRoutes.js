const express = require('express');
const attachmentController = require('../controllers/attachmentController');
const { authenticate } = require('../middleware/authMiddleware');
const { upload } = require('../config/storage');

const router = express.Router();
router.use(authenticate);

router.get('/', attachmentController.listAttachments);
router.post('/', upload.single('file'), attachmentController.uploadAttachment);

module.exports = router;
