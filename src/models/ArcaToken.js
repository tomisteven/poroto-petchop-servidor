const mongoose = require('mongoose');

const arcaTokenSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  token: { type: String, required: true },
  sign: { type: String, required: true },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

module.exports = mongoose.model('ArcaToken', arcaTokenSchema);
