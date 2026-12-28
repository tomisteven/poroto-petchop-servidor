const forge = require('node-forge');
const { XMLParser } = require('fast-xml-parser');
const ArcaToken = require('../../models/ArcaToken');
const { getArcaConfig, loadCredentials } = require('./config');

const parser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  trimValues: true,
  removeNSPrefix: true,
});

const memoryCache = new Map();

const fmtArgDate = (date) => {
  const shifted = new Date(date.getTime() - 3 * 60 * 60 * 1000);
  return shifted.toISOString().replace(/\.\d{3}Z$/, '-03:00');
};

const buildTra = (service = 'wsfe') => {
  const now = new Date();
  const gen = new Date(now.getTime() - 10 * 60 * 1000);
  const exp = new Date(now.getTime() + 10 * 60 * 1000);
  const uniqueId = Math.floor(now.getTime() / 1000);
  return `<?xml version="1.0" encoding="UTF-8"?>
<loginTicketRequest version="1.0">
  <header>
    <uniqueId>${uniqueId}</uniqueId>
    <generationTime>${fmtArgDate(gen)}</generationTime>
    <expirationTime>${fmtArgDate(exp)}</expirationTime>
  </header>
  <service>${service}</service>
</loginTicketRequest>`;
};

const signTra = (tra, certPem, keyPem) => {
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(tra, 'utf8');

  const cert = forge.pki.certificateFromPem(certPem);
  const key = forge.pki.privateKeyFromPem(keyPem);
  p7.addCertificate(cert);
  p7.addSigner({
    key,
    certificate: cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() },
    ],
  });
  p7.sign({ detached: false });
  const der = forge.asn1.toDer(p7.toAsn1()).getBytes();
  return Buffer.from(der, 'binary').toString('base64');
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

const parseLoginResponse = (xml) => {
  const parsed = parser.parse(xml);
  const fault = findKey(parsed, 'Fault');
  if (fault) {
    const msg = findKey(fault, 'faultstring') || 'Error WSAA';
    throw new Error(`WSAA: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
  }
  let loginReturn = findKey(parsed, 'loginCmsReturn');
  if (loginReturn && typeof loginReturn === 'object') loginReturn = JSON.stringify(loginReturn);
  if (!loginReturn || typeof loginReturn !== 'string') {
    throw new Error('WSAA: respuesta inesperada (sin loginCmsReturn)');
  }
  const ta = parser.parse(loginReturn);
  const credentials = findKey(ta, 'credentials');
  const header = findKey(ta, 'header');
  if (!credentials || !credentials.token || !credentials.sign) {
    throw new Error('WSAA: credenciales inválidas en la respuesta');
  }
  return {
    token: String(credentials.token),
    sign: String(credentials.sign),
    expirationTime: header?.expirationTime ? String(header.expirationTime) : null,
  };
};

const requestTa = async (service = 'wsfe') => {
  const cfg = getArcaConfig();
  if (!cfg.cuit) throw new Error('ARCA_CUIT no configurado');
  const { cert, key } = loadCredentials();
  const tra = buildTra(service);
  const cms = signTra(tra, cert, key);

  const soap = `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov">
  <soapenv:Header/>
  <soapenv:Body>
    <wsaa:loginCms>
      <wsaa:in0>${cms}</wsaa:in0>
    </wsaa:loginCms>
  </soapenv:Body>
</soapenv:Envelope>`;

  const res = await fetch(cfg.endpoints.wsaa, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '""' },
    body: soap,
  });
  const text = await res.text();
  if (!res.ok && !text.includes('loginCmsReturn')) {
    throw new Error(`WSAA HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  const ta = parseLoginResponse(text);
  const expiresAt = ta.expirationTime ? new Date(ta.expirationTime) : new Date(Date.now() + 10 * 60 * 60 * 1000);
  return { token: ta.token, sign: ta.sign, expiresAt };
};

const isValid = (ta, marginMs = 5 * 60 * 1000) => {
  if (!ta || !ta.expiresAt) return false;
  return new Date(ta.expiresAt).getTime() - Date.now() > marginMs;
};

const getTa = async (service = 'wsfe') => {
  const cfg = getArcaConfig();
  const cacheKey = `${cfg.ambiente}:${cfg.cuit}:${service}`;
  const cached = memoryCache.get(cacheKey);
  if (cached && isValid(cached)) return cached;

  let doc = await ArcaToken.findOne({ key: cacheKey });
  if (doc && isValid(doc)) {
    memoryCache.set(cacheKey, doc);
    return doc;
  }

  let fresh;
  try {
    fresh = await requestTa(service);
  } catch (error) {
    // Si otro proceso ya generó un TA válido, WSAA puede rechazar el nuevo pedido.
    doc = await ArcaToken.findOne({ key: cacheKey });
    if (doc && isValid(doc)) {
      memoryCache.set(cacheKey, doc);
      return doc;
    }
    throw error;
  }

  const saved = await ArcaToken.findOneAndUpdate(
    { key: cacheKey },
    { key: cacheKey, token: fresh.token, sign: fresh.sign, expiresAt: fresh.expiresAt },
    { upsert: true, new: true },
  );
  memoryCache.set(cacheKey, saved);
  return saved;
};

module.exports = { getTa, clearMemoryCache: () => memoryCache.clear() };
