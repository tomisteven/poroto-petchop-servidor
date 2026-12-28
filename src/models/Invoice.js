const mongoose = require('mongoose');

const invoiceSchema = new mongoose.Schema(
  {
    ambiente: {
      type: String,
      enum: ['homologacion', 'produccion'],
      required: true,
      index: true,
    },
    cbteTipo: {
      type: Number,
      required: true,
    },
    tipoLabel: {
      type: String,
      required: true,
    },
    puntoVenta: {
      type: Number,
      required: true,
    },
    numero: {
      type: Number,
      required: true,
    },
    fecha: {
      type: Date,
      default: Date.now,
      index: true,
    },
    cae: {
      type: String,
      required: true,
    },
    caeVencimiento: {
      type: String,
      required: true,
    },
    importeTotal: {
      type: Number,
      required: true,
    },
    descripcion: {
      type: String,
      default: '',
    },
    docTipo: {
      type: Number,
      required: true,
    },
    docNro: {
      type: String,
      required: true,
    },
    clienteNombre: {
      type: String,
      default: '',
    },
    condicionIvaReceptorId: {
      type: Number,
      required: true,
    },
    condicionIvaReceptorLabel: {
      type: String,
      default: '',
    },
    cliente: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Customer',
    },
    venta: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Sale',
      default: null,
      index: true,
    },
    empleado: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    estado: {
      type: String,
      enum: ['emitida', 'anulada'],
      default: 'emitida',
    },
    observaciones: [String],
  },
  { timestamps: true }
);

invoiceSchema.index({ ambiente: 1, puntoVenta: 1, cbteTipo: 1, numero: 1 }, { unique: true });

module.exports = mongoose.model('Invoice', invoiceSchema);
