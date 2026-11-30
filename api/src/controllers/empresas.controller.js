// Empresas: sólo el administrador general las crea, las modifica o las desactiva.
// No se borran: una empresa desactivada conserva sus usuarios y su actividad,
// pero sus usuarios no pueden entrar.
const empresas = require('../models/empresas.model');
const { olvidarTodos } = require('../middlewares/auth');
const sesiones = require('../models/sesiones.model');
const { HttpError } = require('../middlewares/errors');

const handler = (fn) => (req, res, next) => fn(req, res, next).catch(next);

// CUIT: 11 dígitos (con o sin guiones) y dígito verificador correcto
function cuitValido(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const c = String(v).replace(/[-\s]/g, '');
  if (!/^\d{11}$/.test(c)) throw new HttpError(400, 'El CUIT tiene 11 dígitos, por ejemplo 30-12345678-9.');
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = pesos.reduce((s, p, i) => s + p * Number(c[i]), 0);
  let dv = 11 - (suma % 11);
  if (dv === 11) dv = 0;
  if (dv === 10 || dv !== Number(c[10])) throw new HttpError(400, `El CUIT ${c} no es válido (dígito verificador).`);
  return c;
}

function nombreValido(v) {
  const n = String(v ?? '').trim().slice(0, 80);
  if (!n) throw new HttpError(400, 'Falta el nombre de la empresa.');
  return n;
}

function idValido(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 4294967295) throw new HttpError(400, 'El número de empresa es un entero positivo (el idEmpresa de MARIA).');
  return n;
}

// Tope de usuarios activos y de claves erróneas: vacío o null = sin límite
const LIMITES = {
  max_usuarios: { max: 100000, texto: 'El tope de usuarios es un número entero de 1 a 100000 (vacío = sin tope).' },
  max_intentos: { max: 50, texto: 'Los intentos antes del bloqueo van de 1 a 50 (vacío = no se bloquea).' },
  max_conexiones: { max: 100000, texto: 'Las conexiones simultáneas son un número entero de 1 a 100000 (vacío = sin límite).' },
};
function limite(v, campo) {
  if (v === undefined) return undefined;
  if (v === null || String(v).trim() === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > LIMITES[campo].max) throw new HttpError(400, LIMITES[campo].texto);
  return n;
}
const textoLimite = (v) => (v === null || v === undefined ? 'sin límite' : String(v));

// Conexiones simultáneas (n) <= usuarios activos permitidos (m), si hay tope
function controlarConexiones(n, m) {
  if (n !== null && n !== undefined && m !== null && m !== undefined && n > m) {
    throw new HttpError(400, `Las conexiones simultáneas (${n}) no pueden superar el tope de usuarios activos (${m}).`);
  }
}

const listar = handler(async (req, res) => {
  res.json(await empresas.listar());
});

// POST /api/empresas  { nombre, cuit?, id?, max_usuarios?, max_intentos? }
// id = el idEmpresa de MARIA (opcional). max_intentos por defecto 5.
const crear = handler(async (req, res) => {
  const datos = {
    id: req.body?.id !== undefined && req.body.id !== '' ? idValido(req.body.id) : null,
    nombre: nombreValido(req.body?.nombre),
    cuit: cuitValido(req.body?.cuit),
    maxUsuarios: limite(req.body?.max_usuarios, 'max_usuarios') ?? null,
    maxIntentos: limite(req.body?.max_intentos, 'max_intentos'),
    maxConexiones: limite(req.body?.max_conexiones, 'max_conexiones') ?? null,
  };
  if (datos.maxIntentos === undefined) datos.maxIntentos = 5;
  controlarConexiones(datos.maxConexiones, datos.maxUsuarios);
  res.locals.auditoria = {
    detalle: `empresa ${datos.id ?? '(nueva)'}: ${datos.nombre}, tope de usuarios ${textoLimite(datos.maxUsuarios)}, `
      + `intentos antes del bloqueo ${textoLimite(datos.maxIntentos)}, conexiones ${textoLimite(datos.maxConexiones)}`,
  };
  try {
    res.status(201).json(await empresas.crear(datos));
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      throw new HttpError(409, /Cuit/i.test(err.sqlMessage || '') ? `Ya hay una empresa con el CUIT ${datos.cuit}.` : `Ya existe la empresa ${datos.id}.`);
    }
    throw err;
  }
});

// PATCH /api/empresas/:id  { nombre?, cuit?, activa?, max_usuarios?, max_intentos? }
// Bajar el tope por debajo de los usuarios activos que ya tiene no desactiva a
// nadie: sólo impide dar de alta o activar más hasta que vuelvan a entrar.
const modificar = handler(async (req, res) => {
  const id = idValido(req.params.id);
  const actual = await empresas.buscar(id);
  if (!actual) throw new HttpError(404, 'No existe esa empresa.');
  const cambios = {};
  if (req.body?.nombre !== undefined) cambios.nombre = nombreValido(req.body.nombre);
  if (req.body?.cuit !== undefined) cambios.cuit = cuitValido(req.body.cuit);
  cambios.maxUsuarios = limite(req.body?.max_usuarios, 'max_usuarios');
  cambios.maxIntentos = limite(req.body?.max_intentos, 'max_intentos');
  cambios.maxConexiones = limite(req.body?.max_conexiones, 'max_conexiones');
  controlarConexiones(
    cambios.maxConexiones !== undefined ? cambios.maxConexiones : actual.max_conexiones,
    cambios.maxUsuarios !== undefined ? cambios.maxUsuarios : actual.max_usuarios);
  if (req.body?.activa !== undefined) {
    if (typeof req.body.activa !== 'boolean') throw new HttpError(400, 'activa va true o false (sin comillas).');
    if (!req.body.activa && id === req.usuario.empresa) throw new HttpError(400, 'No podés desactivar tu propia empresa.');
    cambios.activa = req.body.activa;
  }
  const partes = [];
  if (cambios.nombre !== undefined && cambios.nombre !== actual.nombre) partes.push(`nombre "${actual.nombre}" → "${cambios.nombre}"`);
  if (cambios.cuit !== undefined && cambios.cuit !== actual.cuit) partes.push(`CUIT ${actual.cuit || '—'} → ${cambios.cuit || '—'}`);
  if (cambios.activa !== undefined && cambios.activa !== actual.activa) partes.push(cambios.activa ? 'activada' : 'desactivada');
  if (cambios.maxUsuarios !== undefined && cambios.maxUsuarios !== actual.max_usuarios) {
    partes.push(`tope de usuarios ${textoLimite(actual.max_usuarios)} → ${textoLimite(cambios.maxUsuarios)}`);
  }
  if (cambios.maxIntentos !== undefined && cambios.maxIntentos !== actual.max_intentos) {
    partes.push(`intentos antes del bloqueo ${textoLimite(actual.max_intentos)} → ${textoLimite(cambios.maxIntentos)}`);
  }
  if (cambios.maxConexiones !== undefined && cambios.maxConexiones !== actual.max_conexiones) {
    partes.push(`conexiones ${textoLimite(actual.max_conexiones)} → ${textoLimite(cambios.maxConexiones)}`);
  }
  res.locals.auditoria = { detalle: `empresa ${id}: ${partes.join(', ') || 'sin cambios'}` };
  try {
    const r = await empresas.actualizar(id, cambios);
    // Desactivada: sus sesiones se cierran y liberan los lugares
    if (cambios.activa === false && actual.activa) await sesiones.cerrarDeEmpresa(id, 'empresa_inactiva');
    // Los datos de la empresa viajan con cada usuario en la caché del token (activa,
    // nombre, tope): se vacía para que los cambios valgan ya, no dentro de un minuto
    olvidarTodos();
    res.json(r);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new HttpError(409, `Ya hay una empresa con el CUIT ${cambios.cuit}.`);
    throw err;
  }
});

module.exports = { listar, crear, modificar, cuitValido, limite, controlarConexiones };
