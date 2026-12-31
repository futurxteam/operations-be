const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const emailUser = process.env.SMTP_USER || process.env.EMAIL_USER || '';
const emailPass = process.env.SMTP_PASS || process.env.EMAIL_PASS || '';

module.exports = {
  port: Number(process.env.PORT) || 5005,
  nodeEnv: process.env.NODE_ENV || 'development',
  mongoUri: process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/pdca_meeting_management',
  jwtSecret: process.env.JWT_SECRET || 'dev_secret_change_me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  clientUrl: process.env.CLIENT_URL || 'https://operations.futureaceacademy.com',
  uploadDir: process.env.UPLOAD_DIR || 'uploads',
  smtp: {
    host: process.env.SMTP_HOST || (emailUser ? 'smtp.gmail.com' : ''),
    port: Number(process.env.SMTP_PORT) || 587,
    user: emailUser,
    pass: emailPass,
    from: process.env.SMTP_FROM || emailUser || 'noreply@pdca-platform.local',
  },
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: process.env.CLOUDINARY_API_KEY || '',
    apiSecret: process.env.CLOUDINARY_API_SECRET || '',
  },
  lms: {
    apiBaseUrl: process.env.LMS_API_BASE_URL || process.env.FA_LMS_API_URL || '',
    serviceKey: process.env.LMS_SERVICE_KEY || process.env.FA_LMS_API_KEY || process.env.FA_INTEGRATION_API_KEY || '',
  },
  leadManagement: {
    apiBaseUrl: process.env.LEAD_MANAGEMENT_API_URL || '',
    serviceKey: process.env.LEAD_MANAGEMENT_SERVICE_KEY || '',
  },
  hikConnect: {
    domain: process.env.HIK_CONNECT_DOMAIN || 'https://iind.hikcentralconnect.com/api/',
    apiKey: process.env.HIK_CONNECT_API_KEY || '',
    apiSecret: process.env.HIK_CONNECT_API_SECRET || '',
  },
  turn: {
    urls: process.env.TURN_URLS || process.env.TURN_URL || '',
    username: process.env.TURN_USERNAME || '',
    credential: process.env.TURN_CREDENTIAL || '',
  },
};
