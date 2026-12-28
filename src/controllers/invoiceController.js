const mongoose = require('mongoose');
const Invoice = require('../models/Invoice');
const Customer = require('../models/Customer');
const { getArcaConfig } = require('../utils/arca/config');
const wsfe = require('../utils/arca/wsfe');

const TIPOS_COMPROBANTE = {
  11: { codigo: '011', label: 'Factura C' },
  13: { codigo: '013', label: 'Nota de Crédito C' },
};

const CONDICIONES_IVA = [
  { id: 1, label: 'IVA Responsable Inscripto' },
  { id: 4, label: 'IVA Sujeto Exento' },
  { id: 5, label: 'Consumidor Final' },
  { id: 6, label: 'Responsable Monotributo' },
  { id: 7, label: 'Sujeto No Categorizado' },
];

const DOC_TIPOS = {
  80: 'CUIT',
  96: 'DNI',
  99: 'Consumidor Final',
};

const condicionLabel = (id) => CONDICIONES_IVA.find((c) => c.id === Number(id))?.label || '';

const fechaArg = (date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(date));

const formatCaeVto = (ymd) => {
  const s = String(ymd || '');
  if (!/^\d{8}$/.test(s)) return s;
  return `${s.slice(6, 8)}/${s.slice(4, 6)}/${s.slice(0, 4)}`;
};

const numeroFormateado = (ptoVenta, numero) =>
  `${String(ptoVenta).padStart(5, '0')}-${String(numero).padStart(8, '0')}`;

const buildQrUrl = (inv) => {
  const payload = {
    ver: 1,
    fecha: fechaArg(inv.fecha),
    cuit: Number(String(process.env.ARCA_CUIT || '').replace(/\D/g, '') || 0),
    ptoVta: Number(inv.puntoVenta),
    tipoCmp: Number(inv.cbteTipo),
    nroCmp: Number(inv.numero),
    importe: Number(inv.importeTotal),
    moneda: 'PES',
    ctz: 1,
    tipoDocRec: Number(inv.docTipo),
    nroDocRec: Number(inv.docNro || 0),
    tipoCodAut: 'E',
    codAut: Number(inv.cae),
  };
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  return `https://www.afip.gob.ar/fe/qr/?p=${encodeURIComponent(b64)}`;
};

const serializeInvoice = (doc) => {
  const inv = doc.toObject ? doc.toObject() : { ...doc };
  const tipo = TIPOS_COMPROBANTE[inv.cbteTipo] || { codigo: '', label: inv.tipoLabel || '' };
  return {
    ...inv,
    tipoLabel: inv.tipoLabel || tipo.label,
    tipoCodigo: tipo.codigo,
    numeroFormateado: numeroFormateado(inv.puntoVenta, inv.numero),
    fechaYmd: fechaArg(inv.fecha),
    caeVencimientoFormateado: formatCaeVto(inv.caeVencimiento),
    qrUrl: buildQrUrl(inv),
  };
};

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
    const cfg = getArcaConfig();
    if (!cfg.cuit || !cfg.puntoVenta) {
      return res.status(400).json({ message: 'ARCA no está configurado (CUIT o punto de venta faltante).' });
    }

    const body = req.body || {};
    const total = Math.round((Number(body.importe) || 0) * 100) / 100;
    if (!Number.isFinite(total) || total <= 0) {
      return res.status(400).json({ message: 'Ingresá un importe válido mayor a 0.' });
    }
    if (total > 99999999.99) {
      return res.status(400).json({ message: 'El importe es demasiado alto para un comprobante.' });
    }

    const descripcion = String(body.descripcion || '').trim().slice(0, 200);
    const tipoSel = String(body.docTipo || 'consumidor_final').toLowerCase();
    const clienteNombreInput = String(body.clienteNombre || '').trim().slice(0, 120);

    let afipDocTipo = 99;
    let afipDocNro = '0';
    let condicionId = 5;
    let clienteNombre = 'Consumidor Final';

    if (tipoSel === 'consumidor_final' || tipoSel === 'cf') {
      afipDocTipo = 99;
      afipDocNro = '0';
      condicionId = 5;
      clienteNombre = 'Consumidor Final';
    } else if (tipoSel === 'dni') {
      const digits = String(body.docNro || '').replace(/\D/g, '');
      if (digits.length < 6 || digits.length > 9) {
        return res.status(400).json({ message: 'Ingresá un DNI válido (solo números, sin puntos).' });
      }
      afipDocTipo = 96;
      afipDocNro = digits;
      condicionId = Number(body.condicionIvaReceptorId) || 5;
      if (!CONDICIONES_IVA.some((c) => c.id === condicionId)) condicionId = 5;
      if (!clienteNombreInput) {
        return res.status(400).json({ message: 'Ingresá el nombre del cliente para la factura con DNI.' });
      }
      clienteNombre = clienteNombreInput;
    } else if (tipoSel === 'cuit') {
      const digits = String(body.docNro || '').replace(/\D/g, '');
      if (digits.length !== 11) {
        return res.status(400).json({ message: 'Ingresá un CUIT válido de 11 dígitos (sin guiones).' });
      }
      if (!clienteNombreInput) {
        return res.status(400).json({ message: 'Ingresá la razón social o nombre del cliente.' });
      }
      afipDocTipo = 80;
      afipDocNro = digits;
      condicionId = Number(body.condicionIvaReceptorId);
      if (![1, 4, 6, 7].includes(condicionId)) {
        return res.status(400).json({ message: 'Elegí la condición frente al IVA del cliente (Responsable Inscripto, Exento, Monotributo o No Categorizado).' });
      }
      clienteNombre = clienteNombreInput;
    } else {
      return res.status(400).json({ message: 'Tipo de documento inválido.' });
    }

    let clienteId = null;
    if (body.clienteId && mongoose.Types.ObjectId.isValid(body.clienteId)) {
      clienteId = body.clienteId;
    }

    const cbteTipo = 11; // Factura C (monotributo)
    const ptoVta = Number(cfg.puntoVenta);
    const last = await wsfe.getUltimoAutorizado(ptoVta, cbteTipo);
    const numero = last.ultimo + 1;

    const caeResp = await wsfe.solicitarCae({
      ptoVta,
      cbteTipo,
      cbteDesde: numero,
      cbteHasta: numero,
      docTipo: afipDocTipo,
      docNro: afipDocNro,
      impTotal: total,
      condicionIvaReceptorId: condicionId,
    });

    const invoice = await Invoice.create({
      ambiente: cfg.ambiente,
      cbteTipo,
      tipoLabel: TIPOS_COMPROBANTE[cbteTipo].label,
      puntoVenta: ptoVta,
      numero: caeResp.cbteDesde || numero,
      fecha: new Date(),
      cae: caeResp.cae,
      caeVencimiento: caeResp.caeVencimiento,
      importeTotal: total,
      descripcion,
      docTipo: afipDocTipo,
      docNro: afipDocNro,
      clienteNombre,
      condicionIvaReceptorId: condicionId,
      condicionIvaReceptorLabel: condicionLabel(condicionId),
      cliente: clienteId,
      empleado: req.user?._id,
      estado: 'emitida',
      observaciones: caeResp.observaciones || [],
    });

    // Guardar datos fiscales en el cliente si se eligió uno existente
    if (clienteId && (tipoSel === 'dni' || tipoSel === 'cuit')) {
      try {
        await Customer.findByIdAndUpdate(clienteId, {
          documentoTipo: tipoSel,
          documentoNumero: afipDocNro,
          condicionIvaReceptorId: condicionId,
        });
      } catch {
        // no bloqueante
      }
    }

    res.status(201).json({ invoice: serializeInvoice(invoice) });
  } catch (error) {
    console.error('Error emitiendo factura ARCA:', error.message);
    res.status(502).json({ message: error.message || 'No se pudo emitir la factura con ARCA.' });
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
