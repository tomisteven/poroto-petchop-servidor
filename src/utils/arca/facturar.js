const mongoose = require('mongoose');
const Invoice = require('../../models/Invoice');
const Customer = require('../../models/Customer');
const { getArcaConfig } = require('./config');
const wsfe = require('./wsfe');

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

const CONDICIONES_CUIT = [1, 4, 6, 7];

const DOC_TIPOS = {
  80: 'CUIT',
  96: 'DNI',
  99: 'Consumidor Final',
};

const badRequest = (message) => {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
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

/**
 * Valida y normaliza los datos del receptor de la Factura C.
 * Lanza un error con statusCode 400 si los datos no son válidos.
 */
const normalizarReceptor = (input = {}) => {
  const tipoSel = String(input.docTipo || 'consumidor_final').toLowerCase();
  const clienteNombreInput = String(input.clienteNombre || '').trim().slice(0, 120);

  if (tipoSel === 'consumidor_final' || tipoSel === 'cf') {
    return {
      tipoSel: 'consumidor_final',
      afipDocTipo: 99,
      afipDocNro: '0',
      condicionId: 5,
      clienteNombre: 'Consumidor Final',
    };
  }

  if (tipoSel === 'dni') {
    const digits = String(input.docNro || '').replace(/\D/g, '');
    if (digits.length < 6 || digits.length > 9) {
      throw badRequest('Ingresá un DNI válido (solo números, sin puntos).');
    }
    if (!clienteNombreInput) {
      throw badRequest('Ingresá el nombre del cliente para la factura con DNI.');
    }
    return {
      tipoSel: 'dni',
      afipDocTipo: 96,
      afipDocNro: digits,
      condicionId: 5,
      clienteNombre: clienteNombreInput,
    };
  }

  if (tipoSel === 'cuit') {
    const digits = String(input.docNro || '').replace(/\D/g, '');
    if (digits.length !== 11) {
      throw badRequest('Ingresá un CUIT válido de 11 dígitos (sin guiones).');
    }
    if (!clienteNombreInput) {
      throw badRequest('Ingresá la razón social o nombre del cliente.');
    }
    const condicionId = Number(input.condicionIvaReceptorId);
    if (!CONDICIONES_CUIT.includes(condicionId)) {
      throw badRequest('Elegí la condición frente al IVA del cliente (Responsable Inscripto, Exento, Monotributo o No Categorizado).');
    }
    return {
      tipoSel: 'cuit',
      afipDocTipo: 80,
      afipDocNro: digits,
      condicionId,
      clienteNombre: clienteNombreInput,
    };
  }

  throw badRequest('Tipo de documento inválido.');
};

/**
 * Emite una Factura C (monotributo) contra ARCA y la guarda en la colección Invoice.
 * Puede asociarse opcionalmente a una venta (ventaId) y a un cliente (clienteId).
 */
const emitirFacturaARCA = async ({
  importe,
  descripcion = '',
  docTipo = 'consumidor_final',
  docNro = '',
  clienteNombre = '',
  condicionIvaReceptorId,
  clienteId = null,
  empleadoId = null,
  ventaId = null,
} = {}) => {
  const cfg = getArcaConfig();
  if (!cfg.cuit || !cfg.puntoVenta) {
    throw badRequest('ARCA no está configurado (CUIT o punto de venta faltante).');
  }

  const total = Math.round((Number(importe) || 0) * 100) / 100;
  if (!Number.isFinite(total) || total <= 0) {
    throw badRequest('Ingresá un importe válido mayor a 0.');
  }
  if (total > 99999999.99) {
    throw badRequest('El importe es demasiado alto para un comprobante.');
  }

  const receptor = normalizarReceptor({ docTipo, docNro, clienteNombre, condicionIvaReceptorId });
  const desc = String(descripcion || '').trim().slice(0, 200);

  const clienteObjectId = clienteId && mongoose.Types.ObjectId.isValid(clienteId) ? clienteId : null;
  const ventaObjectId = ventaId && mongoose.Types.ObjectId.isValid(ventaId) ? ventaId : null;
  const empleadoObjectId = empleadoId && mongoose.Types.ObjectId.isValid(empleadoId) ? empleadoId : null;

  const cbteTipo = 11; // Factura C (monotributo)
  const ptoVta = Number(cfg.puntoVenta);
  const last = await wsfe.getUltimoAutorizado(ptoVta, cbteTipo);
  const numero = last.ultimo + 1;

  const caeResp = await wsfe.solicitarCae({
    ptoVta,
    cbteTipo,
    cbteDesde: numero,
    cbteHasta: numero,
    docTipo: receptor.afipDocTipo,
    docNro: receptor.afipDocNro,
    impTotal: total,
    condicionIvaReceptorId: receptor.condicionId,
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
    descripcion: desc,
    docTipo: receptor.afipDocTipo,
    docNro: receptor.afipDocNro,
    clienteNombre: receptor.clienteNombre,
    condicionIvaReceptorId: receptor.condicionId,
    condicionIvaReceptorLabel: condicionLabel(receptor.condicionId),
    cliente: clienteObjectId,
    venta: ventaObjectId,
    empleado: empleadoObjectId,
    estado: 'emitida',
    observaciones: caeResp.observaciones || [],
  });

  // Guardar datos fiscales en el cliente si se eligió uno existente con DNI/CUIT
  if (clienteObjectId && receptor.tipoSel !== 'consumidor_final') {
    try {
      await Customer.findByIdAndUpdate(clienteObjectId, {
        documentoTipo: receptor.tipoSel,
        documentoNumero: receptor.afipDocNro,
        condicionIvaReceptorId: receptor.condicionId,
      });
    } catch {
      // no bloqueante
    }
  }

  return { invoice, serialized: serializeInvoice(invoice) };
};

module.exports = {
  TIPOS_COMPROBANTE,
  CONDICIONES_IVA,
  CONDICIONES_CUIT,
  DOC_TIPOS,
  condicionLabel,
  fechaArg,
  formatCaeVto,
  numeroFormateado,
  serializeInvoice,
  normalizarReceptor,
  emitirFacturaARCA,
};
