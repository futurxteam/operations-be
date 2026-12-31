const http = require('http');
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const { ExpressPeerServer } = require('peer');
const env = require('./config/environment');
const { connectDatabase } = require('./config/database');
const { uploadRoot } = require('./config/storage');
const { errorMiddleware } = require('./middleware/errorMiddleware');
const { registerNotificationListeners } = require('./services/notificationService');
const { startScheduler } = require('./services/schedulerService');

const authRoutes = require('./routes/authRoutes');
const organizationRoutes = require('./routes/organizationRoutes');
const departmentRoutes = require('./routes/departmentRoutes');
const roleRoutes = require('./routes/roleRoutes');
const userRoutes = require('./routes/userRoutes');
const meetingRoutes = require('./routes/meetingRoutes');
const agendaRoutes = require('./routes/agendaRoutes');
const minuteRoutes = require('./routes/minuteRoutes');
const decisionRoutes = require('./routes/decisionRoutes');
const taskRoutes = require('./routes/taskRoutes');
const eisenhowerRoutes = require('./routes/eisenhowerRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const handoverRoutes = require('./routes/handoverRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const reportRoutes = require('./routes/reportRoutes');
const auditRoutes = require('./routes/auditRoutes');
const attachmentRoutes = require('./routes/attachmentRoutes');
const attendanceRoutes = require('./routes/attendanceRoutes');
const payrollRoutes = require('./routes/payrollRoutes');
const leaveRoutes = require('./routes/leaveRoutes');

const app = express();
const server = http.createServer(app);

const allowedOrigins = new Set([
  'https://operations-jade-two.vercel.app',
  'https://operations.futureaceacademy.com',
  'http://operations.futureaceacademy.com',
  'https://operations.futureaceacademy.com',
  'http://operations.futureaceacademy.com',
  'http://localhost:5173',
  ...(env.clientUrl ? env.clientUrl.split(',').map((s) => s.trim()).filter(Boolean) : []),
]);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`CORS blocked origin: ${origin}`));
    },
    credentials: true,
  })
);
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(morgan('dev'));
app.use('/uploads', express.static(uploadRoot));
app.use('/peerjs', ExpressPeerServer(server, { path: '/', allow_discovery: true }));

app.get('/api/v1/health', (req, res) => {
  res.json({ success: true, service: 'pdca-meeting-management', phase: 1 });
});

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/organizations', organizationRoutes);
app.use('/api/v1/departments', departmentRoutes);
app.use('/api/v1/roles', roleRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/meetings', meetingRoutes);
app.use('/api/v1/agendas', agendaRoutes);
app.use('/api/v1/minutes', minuteRoutes);
app.use('/api/v1/decisions', decisionRoutes);
app.use('/api/v1/tasks', taskRoutes);
app.use('/api/v1/eisenhower', eisenhowerRoutes);
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/handovers', handoverRoutes);
app.use('/api/v1/dashboards', dashboardRoutes);
app.use('/api/v1/reports', reportRoutes);
app.use('/api/v1/audit', auditRoutes);
app.use('/api/v1/attachments', attachmentRoutes);
app.use('/api/v1/attendance', attendanceRoutes);
app.use('/api/v1/payroll', payrollRoutes);
app.use('/api/v1/leaves', leaveRoutes);

app.use((req, res) => {
  res.status(404).json({ success: false, message: `Route not found: ${req.originalUrl}` });
});

app.use(errorMiddleware);

if (require.main === module) {
  connectDatabase()
    .then(() => {
      registerNotificationListeners();
      startScheduler();
      server.listen(env.port, () => {
        console.log(`[Server] Weekly PDCA Phase 1 API running on http://localhost:${env.port}/api/v1`);
        console.log(`[Server] PeerJS signaling mounted at /peerjs`);
      });
    })
    .catch((err) => {
      console.error('[Server] Startup failed:', err.message);
      process.exit(1);
    });
}

module.exports = app;
