const mongoose = require('mongoose');

const taskDependencySchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true, index: true },
    dependsOnTaskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true },
    type: { type: String, enum: ['DEPENDS_ON', 'BLOCKS'], default: 'DEPENDS_ON' },
  },
  { timestamps: true }
);

taskDependencySchema.index({ taskId: 1, dependsOnTaskId: 1 }, { unique: true });

module.exports = mongoose.model('TaskDependency', taskDependencySchema);
