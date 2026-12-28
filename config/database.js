const mongoose = require('mongoose');
const env = require('./environment');

async function connectDatabase() {
  try {
    mongoose.set('strictQuery', true);
    await mongoose.connect(env.mongoUri, {
      dbName: process.env.MONGO_DB_NAME || 'pdca_meeting_management',
    });
    console.log(`[DB] Connected to MongoDB: ${mongoose.connection.name}`);
  } catch (error) {
    console.error('[DB] MongoDB connection failed:', error.message);
    throw error;
  }
}

module.exports = { connectDatabase };
