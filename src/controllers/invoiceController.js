const mongoose = require('mongoose');
const Invoice = require('../models/Invoice');
const { getArcaConfig } = require('../utils/arca/config');
const wsfe = require('../utils/arca/wsfe');
const {
  CONDICIONES_IVA,
  DOC_TIPOS,
  serializeInvoice,
  emitirFacturaARCA,
} = require('../utils/arca/facturar');

const getConfig = async (req, res) => {
  try {
    const cfg = getArcaConfig();
    res.json({
      ambiente: cfg.ambiente,
      cuit: cfg.cuit,
      puntoVenta: cfg.puntoVenta,
      razonSocial: cfg.razonSocial,
      domicilio: cfg.domicilio,
      condicion: cfg.condicion,
      condicionesIva: CONDICIONES_IVA,
      docTipos: DOC_TIPOS,
    });
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener la configuración de ARCA' });
  }
};

const getStatus = async (req, res) => {
  const cfg = getArcaConfig();
  const result = {
    ambiente: cfg.ambiente,
    cuit: cfg.cuit,
    puntoVenta: cfg.puntoVenta,
    razonSocial: cfg.razonSocial,
    domicilio: cfg.domicilio,
    dummy: null,
    auth: false,
    ultimoAutorizado: null,
    error: null,
  };
  try {
    if (!cfg.cuit || !cfg.puntoVenta) {
      throw new Error('Falta configurar ARCA_CUIT o ARCA_PTO_VENTA.');
    }
    try {
      result.dummy = await wsfe.dummy();
    } catch (e) {
      result.dummy = { error: e.message };
    }
    const last = await wsfe.getUltimoAutorizado(cfg.puntoVenta, 11);
    result.auth = true;
    result.ultimoAutorizado = last.ultimo;
  } catch (error) {
    result.error = error.message || 'No se pudo conectar con ARCA';
  }
  res.json(result);
};

const emitirFactura = async (req, res) => {
  try {
    const body = req.body || {};
    const { serialized } = await emitirFacturaARCA({
      importe: body.importe,
      descripcion: body.descripcion,
      docTipo: body.docTipo,
      docNro: body.docNro,
      clienteNombre: body.clienteNombre,
      condicionIvaReceptorId: body.condicionIvaReceptorId,
      clienteId: body.clienteId,
      empleadoId: req.user?._id,
    });
    res.status(201).json({ invoice: serialized });
  } catch (error) {
    console.error('Error emitiendo factura ARCA:', error.message);
    res.status(error.statusCode || 502).json({ message: error.message || 'No se pudo emitir la factura con ARCA.' });
  }
};

const getInvoices = async (req, res) => {
  try {
    const cfg = getArcaConfig();
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 300);
    const invoices = await Invoice.find({ ambiente: cfg.ambiente })
      .sort({ fecha: -1, numero: -1 })
      .limit(limit);
    res.json(invoices.map(serializeInvoice));
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener las facturas' });
  }
};

const getInvoice = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: 'Factura no encontrada' });
    }
    const cfg = getArcaConfig();
    const invoice = await Invoice.findOne({ _id: req.params.id, ambiente: cfg.ambiente });
    if (!invoice) return res.status(404).json({ message: 'Factura no encontrada' });
    res.json(serializeInvoice(invoice));
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener la factura' });
  }
};

module.exports = {
  getConfig,
  getStatus,
  emitirFactura,
  getInvoices,
  getInvoice,
};
