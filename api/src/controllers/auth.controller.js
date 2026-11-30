const bcrypt = require('bcryptjs');
const usuarios = require('../models/usuarios.model');
const empresas = require('../models/empresas.model');
const { HttpError } = require('../middlewares/errors');
const { firmarToken, olvidarUsuario, ROLES } = require('../middlewares/auth');
const sesiones = require('../models/sesiones.model');

const handler = (fn) => (req, res, next) => fn(req, res, next).catch(next);

// ---------- validaciones ----------
const CLAVE_MIN = 10;

function nombreUsuario(v) {
  const u = String(v || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(u)) {
    throw new HttpError(400, 'El usuario va de 3 a 40 caracteres: letras, números, punto, guion o guion bajo.');
  }
  return u;
}

function claveValida(v) {
  const c = String(v || '');
  if (c.length < CLAVE_MIN) throw new HttpError(400, `La clave tiene que tener al menos ${CLAVE_MIN} caracteres.`);
  if (c.length > 72) throw new HttpError(400, 'La clave no puede superar los 72 caracteres.');  // límite de bcrypt
  return c;
}

function rolValido(v) {
  if (!ROLES.includes(v)) throw new HttpError(400, `El rol es uno de: ${ROLES.join(', ')}.`);
  return v;
}

const hashear = (clave) => bcrypt.hash(clave, 10);

// Bloqueo por claves erróneas seguidas (db/11_limites.sql). El máximo lo fija cada
// empresa (MaxIntentos, por defecto 5; null = nunca). Es permanente: lo levanta un
// administrador. Distinto del freno de abajo, que es temporal y por IP.
const MENSAJE_BLOQUEADO = 'Usuario bloqueado por exceso de claves erróneas. Pedile a un administrador que lo desbloquee.';
// Hash de relleno: se compara contra él cuando el usuario no existe
const HASH_RELLENO = bcrypt.hashSync('relleno-no-es-una-clave', 10);

// ---------- freno a los intentos de login ----------
// 5 intentos fallidos por usuario e IP en 15 minutos. En memoria: alcanza para
// una sola instancia (Render free); se reinicia si se reinicia el servicio.
const VENTANA_MS = 15 * 60 * 1000;
const MAX_FALLOS = 5;
const fallos = new Map();

function controlarIntentos(clave) {
  const f = fallos.get(clave);
  if (f && Date.now() - f.desde < VENTANA_MS && f.n >= MAX_FALLOS) {
    const minutos = Math.ceil((VENTANA_MS - (Date.now() - f.desde)) / 60000);
    throw new HttpError(429, `Demasiados intentos fallidos. Probá de nuevo en ${minutos} ${minutos === 1 ? 'minuto' : 'minutos'}.`);
  }
}

function registrarFallo(clave) {
  const f = fallos.get(clave);
  if (!f || Date.now() - f.desde >= VENTANA_MS) fallos.set(clave, { n: 1, desde: Date.now() });
  else f.n += 1;
}

// Pide otra vez la clave propia antes de una operación delicada (borrar un período).
// Un token robado no alcanza: hace falta la clave, y los errores cuentan para el freno de intentos.
async function verificarClavePropia(req, clave) {
  const claveIntentos = `${req.ip}|${req.usuario.usuario}`;
  controlarIntentos(claveIntentos);
  const u = await usuarios.buscarParaLogin(req.usuario.usuario);
  if (!u || !(await bcrypt.compare(String(clave || ''), u.clave_hash))) {
    registrarFallo(claveIntentos);
    throw new HttpError(400, 'La clave no es correcta.');
  }
}

// ---------- endpoints ----------
const login = handler(async (req, res) => {
  const usuario = String(req.body?.usuario || '').trim().toLowerCase();
  const clave = String(req.body?.clave || '');
  if (!usuario || !clave) throw new HttpError(400, 'Enviá usuario y clave.');
  res.locals.auditoria = { usuario };   // también se registra si falla

  const claveIntentos = `${req.ip}|${usuario}`;
  controlarIntentos(claveIntentos);

  // Un nombre con caracteres que un usuario no puede tener (ñ, acentos, espacios) no se busca:
  // falla igual que una clave equivocada (antes daba error 500 por la intercalación ascii)
  const u = /^[a-z0-9._-]{1,40}$/.test(usuario) ? await usuarios.buscarParaLogin(usuario) : null;
  // Se compara aunque el usuario no exista, para no revelar cuáles existen por el tiempo de respuesta
  const ok = await bcrypt.compare(clave, u ? u.clave_hash : HASH_RELLENO);
  if (u) res.locals.auditoria = { usuario, idEmpresa: u.empresa };
  // Bloqueado: no entra ni con la clave correcta, y los intentos ya no suman
  if (u && u.activo && u.bloqueado) {
    res.locals.auditoria.detalle = 'intento de un usuario bloqueado';
    throw new HttpError(423, MENSAJE_BLOQUEADO);
  }
  if (!u || !ok || !u.activo) {
    registrarFallo(claveIntentos);
    if (u && u.activo) {
      const r = await usuarios.registrarFalloClave(u.id, u.max_intentos);
      if (r.bloqueado) {
        olvidarUsuario(u.id);
        await sesiones.cerrarDeUsuario(u.id, 'bloqueo');
        res.locals.auditoria.detalle = `bloqueado tras ${r.intentos} claves erróneas seguidas`;
        throw new HttpError(423, `Clave incorrecta. ${MENSAJE_BLOQUEADO}`);
      }
      res.locals.auditoria.detalle = `clave errónea ${r.intentos}${u.max_intentos ? ` de ${u.max_intentos}` : ''}`;
    }
    throw new HttpError(401, 'Usuario o clave incorrectos.');
  }
  if (u.rol !== 'general' && !u.empresa_activa) {
    throw new HttpError(401, 'Tu empresa está desactivada: consultá con el administrador.');
  }
  fallos.delete(claveIntentos);
  res.locals.auditoria = { usuario: u.usuario, idUsuario: u.id, idEmpresa: u.empresa };
  // Una sesión por usuario: abrir ésta cierra la que tuviera en otro equipo.
  // Con las conexiones de su empresa ocupadas, no entra (el general no cuenta).
  let sesion;
  try {
    sesion = await sesiones.abrir({ usuario: u, ip: req.ip, navegador: req.get('user-agent') });
  } catch (err) {
    if (!err.sinLugar) throw err;
    const { usadas, max } = err.sinLugar;
    res.locals.auditoria.detalle = `sin conexiones libres: ${usadas} de ${max} en uso`;
    throw new HttpError(409, `${u.empresa_nombre || 'Tu empresa'} tiene en uso ${max === 1 ? 'su única conexión' : `sus ${max} conexiones simultáneas`}. `
      + 'Esperá a que alguien salga, o pedile a un administrador que cierre una conexión.');
  }
  olvidarUsuario(u.id);
  await usuarios.registrarIngreso(u.id);
  const token = firmarToken(u, usuarios.huellaClave(u.clave_hash), sesion.id);
  res.json({
    token,
    tipo: 'Bearer',
    expira: process.env.JWT_EXPIRA || '8h',
    usuario: {
      id: u.id, usuario: u.usuario, nombre: u.nombre, rol: u.rol,
      empresa: u.empresa, empresa_nombre: u.empresa_nombre, empresa_max_usuarios: u.empresa_max_usuarios,
      empresa_max_conexiones: u.empresa_max_conexiones,
    },
    sesion: datosSesion(),
  });
});

// Para la página: cada cuánto manda el latido y a los cuántos minutos vence
const datosSesion = () => ({ minutos: sesiones.minutos(), latido_s: sesiones.latidoSegundos() });

const yo = handler(async (req, res) => {
  const {
    id, usuario, nombre, rol, ultimo_ingreso, empresa, empresa_nombre, empresa_max_usuarios, empresa_max_conexiones,
  } = req.usuario;
  res.json({
    id, usuario, nombre, rol, ultimo_ingreso, empresa, empresa_nombre, empresa_max_usuarios, empresa_max_conexiones,
    sesion: datosSesion(),
  });
});

// POST /api/auth/latido: la página avisa cada latido_s segundos que sigue abierta.
// No hace nada propio: requireLogin ya controló la sesión y renovó su actividad
// (si la sesión se cerró o venció, respondió 401 con el motivo antes de llegar acá).
const latido = handler(async (req, res) => {
  res.json({ ok: true, ...datosSesion() });
});

// POST /api/auth/salir: cierra la sesión y libera su lugar en las conexiones
const salir = handler(async (req, res) => {
  await sesiones.cerrar(req.usuario.sid, 'salida');
  res.json({ ok: true });
});

// ----- conexiones (sesiones vigentes) -----
// general: todas, o las de ?empresa=N; admin: las de su empresa, sin las de los generales.
const listarSesiones = handler(async (req, res) => {
  const general = esGeneral(req.usuario);
  const empresa = general ? (req.query.empresa ? empresaValida(req.query.empresa) : null) : req.usuario.empresa;
  let lista = await sesiones.listarVigentes({ empresa });
  if (!general) lista = lista.filter((s) => s.rol !== 'general');
  res.json({ minutos: sesiones.minutos(), sesiones: lista.map((s) => ({ ...s, propia: s.id === req.usuario.sid })) });
});

// DELETE /api/auth/sesiones/:id: un administrador cierra una conexión (la persona vuelve al login)
const cerrarSesion = handler(async (req, res) => {
  const s = await sesiones.buscar(req.params.id);
  const general = esGeneral(req.usuario);
  const duenio = s ? await usuarios.buscarPorId(s.id_usuario) : null;
  if (!s || !duenio || (!general && (s.empresa !== req.usuario.empresa || duenio.rol === 'general'))) {
    throw new HttpError(404, 'No existe esa conexión.');
  }
  res.locals.auditoria = { detalle: `conexión de ${duenio.usuario}` };
  if (s.id === req.usuario.sid) throw new HttpError(400, 'Es tu propia conexión: para cerrarla usá Salir.');
  if (s.cerrada) return res.json({ ok: true, cerrada: false });
  await sesiones.cerrar(s.id, 'admin');
  res.json({ ok: true, cerrada: true, usuario: duenio.usuario });
});

// El usuario cambia su propia clave. Las demás sesiones abiertas (otra PC, otro
// navegador) dejan de valer; esta sigue con el token nuevo que se devuelve.
// Las claves actuales equivocadas cuentan para el freno de intentos del login.
const cambiarClave = handler(async (req, res) => {
  res.locals.auditoria = { detalle: 'cambio de la clave propia' };
  const actual = String(req.body?.actual || '');
  const nueva = claveValida(req.body?.nueva);
  const claveIntentos = `${req.ip}|${req.usuario.usuario}`;
  controlarIntentos(claveIntentos);
  const u = await usuarios.buscarParaLogin(req.usuario.usuario);
  if (!u || !(await bcrypt.compare(actual, u.clave_hash))) {
    registrarFallo(claveIntentos);
    throw new HttpError(400, 'La clave actual no es correcta.');
  }
  if (nueva === actual) throw new HttpError(400, 'La clave nueva tiene que ser distinta de la actual.');
  const hash = await hashear(nueva);
  await usuarios.actualizar(u.id, { claveHash: hash });
  olvidarUsuario(u.id);
  // Sigue en la misma sesión, con un token que lleva la huella de la clave nueva
  res.json({ ok: true, token: firmarToken(u, usuarios.huellaClave(hash), req.usuario.sid) });
});

// ----- administración de usuarios -----
// general: todos los usuarios de todas las empresas, cualquier rol.
// admin: sólo los de su empresa, con rol admin o consulta; no toca a los generales.
const esGeneral = (u) => u.rol === 'general';

function empresaValida(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'La empresa es un número de empresa (IdEmpresa).');
  return n;
}

async function controlarEmpresa(id) {
  const e = await empresas.buscar(id);
  if (!e) throw new HttpError(400, `No existe la empresa ${id}.`);
  return e;
}

// Tope de usuarios activos de la empresa (db/11_limites.sql): impide sumar uno más
async function controlarTope(idEmpresa) {
  const e = await empresas.buscar(idEmpresa);
  if (e && e.max_usuarios !== null && e.usuarios_activos >= e.max_usuarios) {
    throw new HttpError(409, `${e.nombre} ya tiene ${e.usuarios_activos} usuarios activos y su tope es ${e.max_usuarios}. `
      + 'Para sumar otro, desactivá uno o pedile al administrador general que amplíe el tope.');
  }
}

// El usuario a modificar o eliminar tiene que estar al alcance de quien lo pide
async function usuarioAlcanzable(req) {
  const id = Number.parseInt(req.params.id, 10);
  const actual = Number.isInteger(id) ? await usuarios.buscarPorId(id) : null;
  const visible = actual && (esGeneral(req.usuario) || actual.empresa === req.usuario.empresa);
  if (!visible) throw new HttpError(404, 'No existe ese usuario.');
  if (!esGeneral(req.usuario) && esGeneral(actual)) {
    throw new HttpError(403, 'Sólo un administrador general puede modificar a otro administrador general.');
  }
  return actual;
}

const listarUsuarios = handler(async (req, res) => {
  res.json(await usuarios.listar(esGeneral(req.usuario) ? {} : { empresa: req.usuario.empresa }));
});

const crearUsuario = handler(async (req, res) => {
  const general = esGeneral(req.usuario);
  const datos = {
    usuario: nombreUsuario(req.body?.usuario),
    nombre: String(req.body?.nombre || '').trim().slice(0, 80),
    rol: rolValido(req.body?.rol || 'consulta'),
    // Un administrador de empresa crea usuarios sólo en la suya
    empresa: general && req.body?.empresa !== undefined ? empresaValida(req.body.empresa) : req.usuario.empresa,
    claveHash: await hashear(claveValida(req.body?.clave)),
  };
  if (!datos.nombre) throw new HttpError(400, 'Falta el nombre.');
  if (datos.rol === 'general' && !general) throw new HttpError(403, 'Sólo un administrador general puede crear otro administrador general.');
  if (general) await controlarEmpresa(datos.empresa);
  await controlarTope(datos.empresa);
  res.locals.auditoria = { detalle: `${datos.usuario} (${datos.nombre}), rol ${datos.rol}, empresa ${datos.empresa}` };
  try {
    res.status(201).json(await usuarios.crear(datos));
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new HttpError(409, `Ya existe el usuario ${datos.usuario}.`);
    throw err;
  }
});

// Texto para la auditoría: "profesor: rol consulta → admin, clave cambiada" (nunca la clave)
function describirCambios(actual, cambios) {
  const partes = [];
  if (cambios.nombre !== undefined && cambios.nombre !== actual.nombre) partes.push(`nombre "${actual.nombre}" → "${cambios.nombre}"`);
  if (cambios.rol !== undefined && cambios.rol !== actual.rol) partes.push(`rol ${actual.rol} → ${cambios.rol}`);
  if (cambios.empresa !== undefined && cambios.empresa !== actual.empresa) partes.push(`empresa ${actual.empresa} → ${cambios.empresa}`);
  if (cambios.activo !== undefined && cambios.activo !== actual.activo) partes.push(cambios.activo ? 'activado' : 'desactivado');
  if (cambios.claveHash !== undefined) partes.push('clave cambiada');
  if (cambios.desbloquear && actual.bloqueado) partes.push('desbloqueado');
  return `${actual.usuario}: ${partes.join(', ') || 'sin cambios'}`;
}

// Cambia nombre, rol, empresa, activo o clave (reseteo por el admin). No borra usuarios.
const modificarUsuario = handler(async (req, res) => {
  const actual = await usuarioAlcanzable(req);
  const general = esGeneral(req.usuario);

  const cambios = {};
  if (req.body?.nombre !== undefined) cambios.nombre = String(req.body.nombre ?? '').trim().slice(0, 80);
  if (req.body?.rol !== undefined) cambios.rol = rolValido(req.body.rol);
  if (req.body?.empresa !== undefined) {
    if (!general) throw new HttpError(403, 'Sólo un administrador general puede pasar un usuario a otra empresa.');
    cambios.empresa = empresaValida(req.body.empresa);
    await controlarEmpresa(cambios.empresa);
  }
  if (req.body?.activo !== undefined) {
    if (typeof req.body.activo !== 'boolean') throw new HttpError(400, 'activo va true o false (sin comillas).');
    cambios.activo = req.body.activo;
  }
  if (req.body?.clave !== undefined) cambios.claveHash = await hashear(claveValida(req.body.clave));
  if (req.body?.desbloquear !== undefined) {
    if (typeof req.body.desbloquear !== 'boolean') throw new HttpError(400, 'desbloquear va true o false (sin comillas).');
    cambios.desbloquear = req.body.desbloquear;
  }
  res.locals.auditoria = { detalle: describirCambios(actual, cambios) };
  if (cambios.rol === 'general' && !general) throw new HttpError(403, 'Sólo un administrador general puede dar el rol general.');

  // Nadie se quita a sí mismo el rol que tiene ni se desactiva
  const esElMismo = actual.id === req.usuario.id;
  if (esElMismo && ((cambios.rol && cambios.rol !== actual.rol) || cambios.activo === false)) {
    throw new HttpError(400, 'No podés cambiarte el rol ni desactivarte a vos mismo.');
  }
  // No dejar el sistema sin ningún administrador general activo
  const pierdeGeneral = actual.rol === 'general' && actual.activo
    && ((cambios.rol && cambios.rol !== 'general') || cambios.activo === false);
  if (pierdeGeneral && (await usuarios.contarGeneralesActivos()) <= 1) {
    throw new HttpError(400, 'Es el único administrador general activo: creá otro antes de quitarle el rol o desactivarlo.');
  }
  if (cambios.nombre === '') throw new HttpError(400, 'El nombre no puede quedar vacío.');
  // Tope: cuenta si pasa a activo, o si un activo cambia de empresa
  const destino = cambios.empresa ?? actual.empresa;
  const activoDespues = cambios.activo ?? actual.activo;
  if (activoDespues && (!actual.activo || destino !== actual.empresa)) await controlarTope(destino);

  const { desbloquear, ...datos } = cambios;
  if (desbloquear) await usuarios.desbloquear(actual.id);
  const resultado = await usuarios.actualizar(actual.id, datos);
  olvidarUsuario(actual.id);
  // Desactivado o con clave nueva puesta por un administrador: su conexión se
  // cierra ya y libera el lugar (el token igual dejaría de valer)
  if (datos.activo === false && actual.activo) await sesiones.cerrarDeUsuario(actual.id, 'desactivado');
  else if (datos.claveHash !== undefined) await sesiones.cerrarDeUsuario(actual.id, 'clave');
  res.json(resultado);
});

// Elimina un usuario que nunca ingresó. Si ya ingresó, responde 409 y el
// front ofrece desactivarlo: el historial de accesos no se pierde.
const eliminarUsuario = handler(async (req, res) => {
  const actual = await usuarioAlcanzable(req);
  res.locals.auditoria = { detalle: `${actual.usuario} (${actual.nombre})` };
  if (actual.id === req.usuario.id) throw new HttpError(400, 'No podés eliminar tu propio usuario.');
  if (actual.rol === 'general' && actual.activo && (await usuarios.contarGeneralesActivos()) <= 1) {
    throw new HttpError(400, 'Es el único administrador general activo: no se puede eliminar.');
  }
  if (actual.ultimo_ingreso) {
    throw new HttpError(409, `${actual.usuario} ya ingresó al sistema: para conservar el historial no se elimina, se desactiva.`);
  }
  await usuarios.eliminar(actual.id);
  await sesiones.cerrarDeUsuario(actual.id, 'baja');
  olvidarUsuario(actual.id);
  res.json({ ok: true, eliminado: actual.usuario });
});

module.exports = { MENSAJE_BLOQUEADO, login, yo, latido, salir, listarSesiones, cerrarSesion, cambiarClave, verificarClavePropia, listarUsuarios, crearUsuario, modificarUsuario, eliminarUsuario, hashear, claveValida, nombreUsuario, rolValido, empresaValida, esGeneral };
