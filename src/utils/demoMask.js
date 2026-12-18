const DEMO_MASK = '*****';

// Claves que NO se enmascaran aunque coincidan con algún patrón (precios públicos / configuración de venta suelta)
const EXCEPTIONS = new Set(['margensuelto']);

const isException = (k) => EXCEPTIONS.has(k) || k.startsWith('margensuelto');

// Claves exactas (en minúsculas) que representan importes, totales o cobros
const EXACT_KEYS = new Set([
  'total',
  'subtotal',
  'totalfinal',
  'totalneto',
  'totalcosto',
  'preciounitario',
  'valorunitario',
  'valortotal',
  'vuelto',
  'ticketpromedio',
]);

// Patrones sobre la clave en minúsculas
const PATTERNS = [
  /costo/,           // costo, costoTotal, subtotalCosto, costoVenta, costoHistorico, etc.
  /preciocompra/,    // precioCompra, precioCompraHisto
  /ganancia/,        // ganancia, gananciaNeta, gananciaTotal, etc.
  /facturacion/,     // facturacion, facturacionHoy, facturacionTotal, etc.
  /ingreso/,         // ingresos, ingresosGenerados, etc.
  /^margen/,         // margen, margenGanancia, margenPromedioPct, etc. (excepto margenSuelto)
  /^gastos?/,        // gastos, gastosHoy, gastosMes, gastosTotal, gasto, etc.
  /gastototal/,
  /totalgastos/,
  /^egreso/,
  /^balance/,         // flujo de caja: balance diario/total
  /promedio/,        // promedioDiario, promedio, etc.
  /impuesto/,        // impuestos, impuestosTotal, impuestosPago, impuestosHoy, etc.
  /retencion/,       // retencionIIBB
  /comision/,        // comisionMP
  /^monto/,          // monto, montoTotal, montoPagado, etc.
  /totalgastado/,    // totalGastado (clientes)
  /gastado/,         // gastado, gastadoPedidosWeb, totalGastado
  /^subtotal/,       // subtotal, subtotalVenta, subtotalCosto
  /valorcosto/,      // Statistics: valor a precio de costo
  /valorcoste/,
  /valorventa/,      // Statistics: valor potencial de venta
  /valorinventario/,
  /^pagado$/,        // gastos fijos: importe pagado
  /^pendiente$/,     // gastos fijos: importe pendiente
  /totalpagado/,
  /totalpendiente/,
  /^saldo/,
  /^deuda/,
  /^proyeccion/,     // proyección de facturación de fin de mes
  /^roi/,           // ROI / rentabilidad calculada sobre costos
  /^perdida/,
  /^utilidad/,
  /^rentabilidad/,
  /^billing$/,
  /^cost$/,
  /^profit$/,
  /^taxes$/,
  /^efectivo/,       // efectivo, efectivoEnCaja, efectivoPagado, efectivoVuelto
  /^tarjeta/,        // tarjeta, tarjetaDebito
  /^transferencia$/,
];

const isSensitiveKey = (key) => {
  const k = String(key).toLowerCase();
  if (isException(k)) return false;
  if (EXACT_KEYS.has(k)) return true;
  return PATTERNS.some((re) => re.test(k));
};

const maskForDemo = (value) => {
  if (Array.isArray(value)) return value.map(maskForDemo);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (typeof val === 'number' && isSensitiveKey(key)) {
        out[key] = DEMO_MASK;
      } else if (val && typeof val === 'object') {
        out[key] = maskForDemo(val);
      } else {
        out[key] = val;
      }
    }
    return out;
  }
  return value;
};

module.exports = { DEMO_MASK, maskForDemo, isSensitiveKey };
