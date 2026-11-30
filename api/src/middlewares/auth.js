// Autenticación con JWT (Authorization: Bearer <token>).
//
//  requireAuth     rutas de consulta (/api/impo): sólo exige token si AUTH_ENABLED=true,
//                  para que la página de prueba siga abierta mientras el front no tenga login.
//                  Abierta, igual lee el token si viene, para que la auditoría sepa quién fue.
//  requireLogin    exige token SIEMPRE, sin importar AUTH_ENABLED.
//  requireRol(...) además del token, exige uno de los roles. Lo usan las rutas
//                  sensibles (SQL libre, alta de usuarios): nunca quedan abiertas.
//
// Roles (db/10_empresas.sql): general administra todo el sistema; admin, sólo su
// empresa (sus usuarios y su actividad); consulta usa las consultas.
const jwt = require('jsonwebtoken');
const usuarios = require('../models/usuarios.model');
const sesiones = require('../models/sesiones.model');
const { HttpError } = require('./errors');

const EMISOR = 'comex-api';
const ROLES = ['general', 'admin', 'consulta'];

function secreto() {
  const s = process.env.JWT_SECRET || '';
  if (s.length < 32) {
    throw new HttpError(500, 'Falta configurar JWT_SECRET en el servidor (al menos 32 caracteres).');
  }
  return s;
}

// `huella` identifica la clave vigente (ver usuarios.buscarVigente): el token
// deja de valer si la clave cambia, la cambie el usuario o un administrador.
// `sid` es la sesión (db/12_sesiones.sql): el token vale mientras siga abierta.
function firmarToken(usuario, huella, sid) {
  return jwt.sign(
    { sub: String(usuario.id), usuario: usuario.usuario, rol: usuario.rol, cv: huella, sid },
    secreto(),
    { algorithm: 'HS256', expiresIn: process.env.JWT_EXPIRA || '8h', issuer: EMISOR },
  );
}

// El token dice quién es; la base dice si sigue activo y con qué rol.
// Se consulta como mucho una vez por minuto por usuario.
const CACHE_MS = 60 * 1000;
const cache = new Map();

async function usuarioVigente(id) {
  const guardado = cache.get(id);
  if (guardado && Date.now() - guardado.hora < CACHE_MS) return guardado.usuario;
  const usuario = await usuarios.buscarVigente(id);
  cache.set(id, { hora: Date.now(), usuario });
  return usuario;
}

function olvidarUsuario(id) {
  cache.delete(String(id));
}

// Al desactivar o reactivar una empresa cambian todos sus usuarios a la vez
function olvidarTodos() {
  cache.clear();
}

// Por qué la sesión ya no vale, en palabras para la persona (la página lo muestra en el login)
function textoSesionCerrada(motivo) {
  return {
    otro_ingreso: 'Tu sesión se cerró porque ingresaste con tu usuario desde otro equipo o navegador.',
    inactividad: `Tu sesión se cerró: la página estuvo cerrada o sin conexión más de ${sesiones.minutos()} minutos.`,
    salida: 'Saliste del sistema: volvé a iniciar sesión.',
    admin: 'Un administrador cerró tu sesión.',
    clave: 'La clave cambió: volvé a iniciar sesión.',
    empresa_inactiva: 'Tu empresa está desactivada: consultá con el administrador.',
  }[motivo] || 'Tu sesión ya no es válida: volvé a iniciar sesión.';
}

async function leerToken(req) {
  const [tipo, token] = String(req.headers.authorization || '').split(' ');
  if (tipo !== 'Bearer' || !token) throw new HttpError(401, 'Iniciá sesión: falta el token (Authorization: Bearer ...).');
  let datos;
  try {
    datos = jwt.verify(token, secreto(), { algorithms: ['HS256'], issuer: EMISOR });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(401, err.name === 'TokenExpiredError' ? 'La sesión venció; volvé a iniciar sesión.' : 'Token inválido.');
  }
  const usuario = await usuarioVigente(datos.sub);
  if (!usuario || !usuario.activo) throw new HttpError(401, 'El usuario no existe o está desactivado.');
  if (usuario.bloqueado) throw new HttpError(401, 'Tu usuario está bloqueado por exceso de claves erróneas: pedile a un administrador que lo desbloquee.');
  if (usuario.rol !== 'general' && !usuario.empresa_activa) throw new HttpError(401, 'Tu empresa está desactivada: consultá con el administrador.');
  if (datos.cv !== usuario.huella) throw new HttpError(401, 'La clave cambió: volvé a iniciar sesión.');
  // La sesión se controla en cada pedido (sin caché): cerrarla vale al instante
  const sesion = await sesiones.controlar(datos.sid, usuario.id);
  if (!sesion.ok) throw new HttpError(401, textoSesionCerrada(sesion.motivo));
  const { huella, ...sinHuella } = usuario;
  return { ...sinHuella, sid: datos.sid };
}

const requireLogin = (req, res, next) => {
  leerToken(req).then((u) => { req.usuario = u; next(); }).catch(next);
};

// Con AUTH_ENABLED=false las consultas quedan abiertas, pero si el pedido trae
// un token válido igual se sabe quién es: así la auditoría lo registra a su nombre.
// Un token vencido o inválido no frena nada: se consulta como anónimo.
const requireAuth = (req, res, next) => {
  if (process.env.AUTH_ENABLED === 'true') return requireLogin(req, res, next);
  if (!req.headers.authorization) return next();
  leerToken(req).then((u) => { req.usuario = u; }).catch(() => {}).finally(() => next());
};

const requireRol = (...roles) => (req, res, next) => {
  leerToken(req).then((u) => {
    req.usuario = u;   // antes del control de rol: la auditoría registra quién intentó
    if (!roles.includes(u.rol)) throw new HttpError(403, 'Tu usuario no tiene permiso para esta operación.');
    next();
  }).catch(next);
};

module.exports = { requireAuth, requireLogin, requireRol, firmarToken, olvidarUsuario, olvidarTodos, ROLES };
