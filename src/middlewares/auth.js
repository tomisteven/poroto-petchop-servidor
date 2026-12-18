const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { maskForDemo } = require('../utils/demoMask');

const DEMO_AI_PREFIXES = [
  '/api/ai-features',
  '/api/ai-features-history',
  '/api/ai-history',
  '/api/recommendations',
];

const isAiPath = (path) => DEMO_AI_PREFIXES.some((p) => path === p || path.startsWith(p + '/'));

const protect = async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    try {
      token = req.headers.authorization.split(' ')[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      // Obtener el usuario, excluyendo la contraseña
      req.user = await User.findById(decoded.id).select('-password');

      if (!req.user || !req.user.activo) {
        return res.status(401).json({ message: 'No autorizado, usuario inactivo o no existe' });
      }

      // === Rol demo: solo lectura, sin datos sensibles y sin funciones de IA ===
      if (req.user.rol === 'demo') {
        const path = req.originalUrl.split('?')[0];
        const method = req.method.toUpperCase();
        const esLectura = ['GET', 'HEAD', 'OPTIONS'].includes(method);
        const esVentaDemo = method === 'POST' && path === '/api/sales';
        const esLogout = path === '/api/auth/logout';

        if (!esLectura && !esVentaDemo && !esLogout) {
          return res.status(403).json({
            code: 'DEMO_READONLY',
            message: 'El usuario de demostración es solo de visualización: no puede guardar cambios.',
          });
        }

        if (isAiPath(path)) {
          return res.status(403).json({
            code: 'DEMO_AI_BLOCKED',
            message: 'Las funciones de IA no están disponibles en el usuario de demostración.',
          });
        }

        // Enmascarar automáticamente costos, ganancias, facturación y totales en las respuestas
        const originalJson = res.json.bind(res);
        res.json = (body) => {
          try {
            const plain = JSON.parse(JSON.stringify(body));
            return originalJson(maskForDemo(plain));
          } catch {
            return originalJson(body);
          }
        };
      }

      next();
    } catch (error) {
      console.error(error);
      res.status(401).json({ message: 'No autorizado, token fallido' });
    }
  }

  if (!token) {
    res.status(401).json({ message: 'No autorizado, no hay token' });
  }
};

const admin = (req, res, next) => {
  if (req.user && req.user.rol === 'admin') {
    next();
  } else {
    res.status(403).json({ message: 'No autorizado como administrador' });
  }
};

module.exports = { protect, admin };
