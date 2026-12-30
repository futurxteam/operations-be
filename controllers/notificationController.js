const Notification = require('../models/Notification');
const NotificationPreference = require('../models/NotificationPreference');
const { asyncHandler } = require('../utils/httpUtils');

exports.listNotifications = asyncHandler(async (req, res) => {
  const filter = { userId: req.user._id };
  if (req.query.unreadOnly === 'true') filter.isRead = false;

  const [notifications, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).limit(50),
    Notification.countDocuments({ userId: req.user._id, isRead: false }),
  ]);

  res.json({ success: true, notifications, unreadCount });
});

exports.markAsRead = asyncHandler(async (req, res) => {
  await Notification.updateOne(
    { _id: req.params.id, userId: req.user._id },
    { $set: { isRead: true, readAt: new Date() } }
  );
  res.json({ success: true });
});

exports.markAllAsRead = asyncHandler(async (req, res) => {
  await Notification.updateMany(
    { userId: req.user._id, isRead: false },
    { $set: { isRead: true, readAt: new Date() } }
  );
  res.json({ success: true });
});

exports.getPreferences = asyncHandler(async (req, res) => {
  let pref = await NotificationPreference.findOne({ userId: req.user._id });
  if (!pref) {
    pref = await NotificationPreference.create({
      organizationId: req.user.organizationId,
      userId: req.user._id,
    });
  }
  res.json({ success: true, preferences: pref });
});

exports.updatePreferences = asyncHandler(async (req, res) => {
  const { inAppEnabled, emailEnabled, whatsappEnabled, pushEnabled } = req.body;
  const isAdmin = Boolean(
    req.user?.isSystemAdmin ||
    req.userPermissions?.has('*') ||
    req.userPermissions?.has('organization.manage')
  );
  const pref = await NotificationPreference.findOneAndUpdate(
    { userId: req.user._id },
    {
      $set: {
        organizationId: req.user.organizationId,
        ...(inAppEnabled !== undefined ? { inAppEnabled } : {}),
        ...(isAdmin && emailEnabled !== undefined ? { emailEnabled } : {}),
        ...(whatsappEnabled !== undefined ? { whatsappEnabled } : {}),
        ...(pushEnabled !== undefined ? { pushEnabled } : {}),
      },
    },
    { upsert: true, new: true }
  );
  res.json({ success: true, preferences: pref });
});
