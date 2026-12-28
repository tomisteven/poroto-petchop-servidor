const { XMLParser } = require('fast-xml-parser');
const { getArcaConfig } = require('./config');
const { getTa } = require('./wsaa');

const AR_NS = 'http://ar.gov.afip.dif.FEV1/';

const parser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  trimValues: true,
  removeNSPrefix: true,
});

const toArray = (v) => {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
};

const findKey = (obj, key) => {
  if (!obj || typeof obj !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, key)) return obj[key];
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object') {
      const found = findKey(value, key);
      if (found !== undefined) return found;
    }
  }
  return undefined;
};

const collectMessages = (node) => {
  const msgs = [];
  if (!node || typeof node !== 'object') return msgs;
  for (const key of ['Err', 'Obs', 'Ev']) {
    for (const item of toArray(node[key])) {
      if (item && typeof item === 'object') {
        const code = item.Code ?? item.code ?? '';
        const msg = item.Msg ?? item.msg ?? '';
        if (msg) msgs.push(`${code ? `[${code}] ` : ''}${msg}`);
      } else if (typeof item === 'string') {
        msgs.push(item);
      }
    }
  }
  return msgs;
};

const authXml = (ta, cuit) =>
  `<ar:Auth><ar:Token>${ta.token}</ar:Token><ar:Sign>${ta.sign}</ar:Sign><ar:Cuit>${cuit}</ar:Cuit></ar:Auth>`;

const callWsfe = async (method, innerXml) => {
  const cfg = getArcaConfig();
  if (!cfg.cuit) throw new Error('ARCA_CUIT no configurado');

  const ta = method === 'FEDummy' ? null : await getTa('wsfe');

  const body = method === 'FEDummy' ? '' : `${authXml(ta, cfg.cuit)}${innerXml || ''}`;
  const soap = `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="${AR_NS}">
  <soapenv:Header/>
  <soapenv:Body>
    <ar:${method}>${body}</ar:${method}>
  </soapenv:Body>
</soapenv:Envelope>`;

  const res = await fetch(cfg.endpoints.wsfe, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset=utf-8',
      SOAPAction: `"${AR_NS}${method}"`,
    },
    body: soap,
  });
  const text = await res.text();
  const parsed = parser.parse(text);
  const fault = findKey(parsed, 'Fault');
  if (fault) {
    const msg = findKey(fault, 'faultstring') || 'Error SOAP WSFEv1';
    throw new Error(`WSFE: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
  }
  if (!res.ok && !text.includes(`${method}Result`)) {
    throw new Error(`WSFE HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  const result = findKey(parsed, `${method}Result`) ?? findKey(parsed, `${method}Response`) ?? parsed;
  return result;
};

const assertNoErrors = (result, context) => {
  const msgs = collectMessages(result);
  if (msgs.length) {
    const err = new Error(`${context}: ${msgs.join(' | ')}`);
    err.afipMessages = msgs;
    throw err;
  }
};

const dummy = async () => {
  const result = await callWsfe('FEDummy');
  return {
    appServer: String(result.AppServer ?? ''),
    dbServer: String(result.DbServer ?? ''),
    authServer: String(result.AuthServer ?? ''),
  };
};

const getPuntosVenta = async () => {
  const result = await callWsfe('FEParamGetPtosVenta');
  assertNoErrors(result, 'Consultar puntos de venta');
  const list = findKey(result, 'PtoVenta');
  return toArray(list).map((p) => ({
    numero: Number(p.Nro ?? p.PtoVta ?? 0),
    emisionTipo: String(p.EmisionTipo ?? ''),
    bloqueado: String(p.Bloqueado ?? ''),
    baja: String(p.FchBaja ?? ''),
  }));
};

const getUltimoAutorizado = async (ptoVta, cbteTipo) => {
  const result = await callWsfe(
    'FECompUltimoAutorizado',
    `<ar:PtoVta>${ptoVta}</ar:PtoVta><ar:CbteTipo>${cbteTipo}</ar:CbteTipo>`,
  );
  assertNoErrors(result, 'Consultar último comprobante');
  return {
    puntoVenta: Number(result.PtoVta ?? ptoVta),
    cbteTipo: Number(result.CbteTipo ?? cbteTipo),
    ultimo: Number(result.CbteNro ?? 0),
  };
};

const fechaArgYmd = (date = new Date()) => {
  const d = new Date(date.getTime() - 3 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10).replace(/-/g, '');
};

const solicitarCae = async ({
  ptoVta,
  cbteTipo = 11,
  cbteDesde,
  cbteHasta = cbteDesde,
  cbteFch,
  docTipo,
  docNro,
  impTotal,
  condicionIvaReceptorId = 5,
  monId = 'PES',
  monCotiz = 1,
}) => {
  const total = Number(impTotal).toFixed(2);
  const fecha = cbteFch || fechaArgYmd();
  const det = `
    <ar:Concepto>1</ar:Concepto>
    <ar:DocTipo>${docTipo}</ar:DocTipo>
    <ar:DocNro>${docNro}</ar:DocNro>
    <ar:CbteDesde>${cbteDesde}</ar:CbteDesde>
    <ar:CbteHasta>${cbteHasta}</ar:CbteHasta>
    <ar:CbteFch>${fecha}</ar:CbteFch>
    <ar:ImpTotal>${total}</ar:ImpTotal>
    <ar:ImpTotConc>0</ar:ImpTotConc>
    <ar:ImpNeto>${total}</ar:ImpNeto>
    <ar:ImpOpEx>0</ar:ImpOpEx>
    <ar:ImpTrib>0</ar:ImpTrib>
    <ar:ImpIVA>0</ar:ImpIVA>
    <ar:MonId>${monId}</ar:MonId>
    <ar:MonCotiz>${monCotiz}</ar:MonCotiz>
    <ar:CondicionIVAReceptorId>${condicionIvaReceptorId}</ar:CondicionIVAReceptorId>
  `;

  const inner = `
    <ar:FeCAEReq>
      <ar:FeCabReq>
        <ar:CantReg>1</ar:CantReg>
        <ar:PtoVta>${ptoVta}</ar:PtoVta>
        <ar:CbteTipo>${cbteTipo}</ar:CbteTipo>
      </ar:FeCabReq>
      <ar:FeDetReq>
        <ar:FECAEDetRequest>${det}</ar:FECAEDetRequest>
      </ar:FeDetReq>
    </ar:FeCAEReq>
  `;

  const result = await callWsfe('FECAESolicitar', inner);
  assertNoErrors(result, 'Solicitar CAE');

  const cab = findKey(result, 'FeCabResp') || {};
  const detResp = toArray(findKey(result, 'FECAEDetResponse'))[0] || {};
  const observaciones = collectMessages(detResp);
  const resultado = String(detResp.Resultado ?? cab.Resultado ?? '');

  if (resultado !== 'A') {
    const err = new Error(
      `ARCA rechazó el comprobante${observaciones.length ? `: ${observaciones.join(' | ')}` : ''}`,
    );
    err.afipMessages = observaciones;
    err.afipResult = { cab, det: detResp };
    throw err;
  }

  return {
    resultado,
    cae: String(detResp.CAE ?? ''),
    caeVencimiento: String(detResp.CAEFchVto ?? ''),
    cbteDesde: Number(detResp.CbteDesde ?? cbteDesde),
    cbteHasta: Number(detResp.CbteHasta ?? cbteHasta),
    cbteFch: String(detResp.CbteFch ?? fecha),
    observaciones,
  };
};

module.exports = {
  dummy,
  getPuntosVenta,
  getUltimoAutorizado,
  solicitarCae,
  fechaArgYmd,
};
