const Attachment = require('../models/Attachment');
const { isCloudinaryConfigured, uploadBufferToCloudinary } = require('../config/storage');
const { asyncHandler, AppError } = require('../utils/httpUtils');

exports.listAttachments = asyncHandler(async (req, res) => {
  const filter = { organizationId: req.user.organizationId };
  if (req.query.entityType) filter.entityType = req.query.entityType;
  if (req.query.entityId) filter.entityId = req.query.entityId;

  const attachments = await Attachment.find(filter)
    .populate('uploadedBy', 'name email')
    .sort({ createdAt: -1 });
  res.json({ success: true, attachments });
});

exports.uploadAttachment = asyncHandler(async (req, res) => {
  if (!req.file) throw new AppError('File is required', 400);
  const { entityType, entityId } = req.body;
  if (!entityType || !entityId) throw new AppError('entityType and entityId are required', 400);

  let fileUrl = '';
  if (isCloudinaryConfigured && req.file.buffer) {
    const result = await uploadBufferToCloudinary(req.file.buffer, req.file.originalname);
    fileUrl = result.secure_url;
  } else {
    fileUrl = `/uploads/${req.file.filename}`;
  }

  const attachment = await Attachment.create({
    organizationId: req.user.organizationId,
    fileName: req.file.originalname,
    fileUrl,
    mimeType: req.file.mimetype,
    size: req.file.size,
    entityType,
    entityId,
    uploadedBy: req.user._id,
  });

  res.status(201).json({ success: true, attachment });
});
