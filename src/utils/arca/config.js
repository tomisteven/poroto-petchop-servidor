const fs = require('fs');
const path = require('path');

const SERVER_ROOT = path.resolve(__dirname, '../../..');

const ENDPOINTS = {
  homologacion: {
    wsaa: 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms',
    wsfe: 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx',
  },
  produccion: {
    wsaa: 'https://wsaa.afip.gov.ar/ws/services/LoginCms',
    wsfe: 'https://servicios1.afip.gov.ar/wsfev1/service.asmx',
  },
};

const getArcaConfig = () => {
  const rawAmb = String(process.env.ARCA_AMBIENTE || 'homologacion').toLowerCase();
  const ambiente = rawAmb === 'produccion' ? 'produccion' : 'homologacion';
  const cuit = String(process.env.ARCA_CUIT || '').replace(/\D/g, '');
  const puntoVenta = Number(process.env.ARCA_PTO_VENTA || 0);
  const razonSocial = process.env.ARCA_RAZON_SOCIAL || '';
  const domicilio = process.env.ARCA_DOMICILIO || '';
  const condicion = process.env.ARCA_CONDICION || 'monotributo';
  return {
    ambiente,
    endpoints: ENDPOINTS[ambiente],
    cuit,
    puntoVenta,
    razonSocial,
    domicilio,
    condicion,
  };
};

const loadCredentials = () => {
  const cfg = getArcaConfig();
  let cert;
  let key;

  if (process.env.ARCA_CERT_B64) {
    cert = Buffer.from(process.env.ARCA_CERT_B64, 'base64').toString('utf8');
  } else {
    const certPath = process.env.ARCA_CERT_PATH || path.join(SERVER_ROOT, '.arca', `${cfg.ambiente}.crt`);
    cert = fs.readFileSync(certPath, 'utf8');
  }

  if (process.env.ARCA_KEY_B64) {
    key = Buffer.from(process.env.ARCA_KEY_B64, 'base64').toString('utf8');
  } else {
    const rawKey = process.env.ARCA_KEY_PEM
      ? process.env.ARCA_KEY_PEM.replace(/\\n/g, '\n')
      : fs.readFileSync(process.env.ARCA_KEY_PATH || path.join(SERVER_ROOT, '.arca', `${cfg.ambiente}.key`), 'utf8');
    key = rawKey;
  }

  return { cert, key };
};

module.exports = { getArcaConfig, loadCredentials };
