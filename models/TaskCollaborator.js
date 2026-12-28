const mongoose = require('mongoose');

const taskCollaboratorSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  },
  { timestamps: true }
);

taskCollaboratorSchema.index({ taskId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.model('TaskCollaborator', taskCollaboratorSchema);
