// Empresas (db/10_empresas.sql). IdEmpresa es el mismo número que usa el Módulo
// MARIA (idEmpresa en CARATULA, CONFIGURACIONMARIA, etc.).
const pool = require('../config/db');

// max_usuarios: usuarios activos permitidos (null = sin tope); max_intentos: claves
// erróneas seguidas que bloquean a un usuario (null = nunca). Ver db/11_limites.sql
const COLUMNAS = `e.IdEmpresa AS id, e.Nombre AS nombre, e.Cuit AS cuit, e.Activa = 1 AS activa, e.CreadaEn AS creada_en,
  e.MaxUsuarios AS max_usuarios, e.MaxIntentos AS max_intentos,
  (SELECT COUNT(*) FROM usuarios u WHERE u.IdEmpresa = e.IdEmpresa AND u.Bloqueado = 1) AS usuarios_bloqueados,
  (SELECT COUNT(*) FROM usuarios u WHERE u.IdEmpresa = e.IdEmpresa) AS usuarios,
  (SELECT COUNT(*) FROM usuarios u WHERE u.IdEmpresa = e.IdEmpresa AND u.Activo = 1) AS usuarios_activos`;

const numeroONulo = (v) => (v === null || v === undefined ? null : Number(v));
const normalizar = (r) => ({
  ...r, activa: Boolean(r.activa), usuarios: Number(r.usuarios), usuarios_activos: Number(r.usuarios_activos),
  usuarios_bloqueados: Number(r.usuarios_bloqueados), max_usuarios: numeroONulo(r.max_usuarios), max_intentos: numeroONulo(r.max_intentos),
});

async function listar() {
  const [rows] = await pool.query(`SELECT ${COLUMNAS} FROM empresa e ORDER BY e.Nombre`);
  return rows.map(normalizar);
}

async function buscar(id) {
  const [rows] = await pool.query(`SELECT ${COLUMNAS} FROM empresa e WHERE e.IdEmpresa = ?`, [id]);
  return rows[0] ? normalizar(rows[0]) : null;
}

// Sin número, toma el siguiente libre
async function crear({ id, nombre, cuit, maxUsuarios = null, maxIntentos = 5 }) {
  let nuevo = id;
  if (!nuevo) {
    const [[{ siguiente }]] = await pool.query('SELECT COALESCE(MAX(IdEmpresa), 0) + 1 AS siguiente FROM empresa');
    nuevo = Number(siguiente);
  }
  await pool.query('INSERT INTO empresa (IdEmpresa, Nombre, Cuit, MaxUsuarios, MaxIntentos) VALUES (?, ?, ?, ?, ?)',
    [nuevo, nombre, cuit || null, maxUsuarios, maxIntentos]);
  return buscar(nuevo);
}

async function actualizar(id, { nombre, cuit, activa, maxUsuarios, maxIntentos }) {
  const cambios = [];
  const valores = [];
  if (nombre !== undefined) { cambios.push('Nombre = ?'); valores.push(nombre); }
  if (cuit !== undefined) { cambios.push('Cuit = ?'); valores.push(cuit || null); }
  if (activa !== undefined) { cambios.push('Activa = ?'); valores.push(activa ? 1 : 0); }
  if (maxUsuarios !== undefined) { cambios.push('MaxUsuarios = ?'); valores.push(maxUsuarios); }
  if (maxIntentos !== undefined) { cambios.push('MaxIntentos = ?'); valores.push(maxIntentos); }
  if (cambios.length) await pool.query(`UPDATE empresa SET ${cambios.join(', ')} WHERE IdEmpresa = ?`, [...valores, id]);
  return buscar(id);
}

module.exports = { listar, buscar, crear, actualizar };
