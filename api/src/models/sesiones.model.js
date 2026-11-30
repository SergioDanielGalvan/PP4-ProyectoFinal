// Sesiones del lado del servidor (db/12_sesiones.sql), como $_SESSION en PHP.
//
// Una sesión está VIGENTE si no se cerró y tuvo actividad en los últimos
// SESION_MINUTOS. Las vencidas no se marcan con un proceso aparte: dejan de
// contar solas, y se cierran con Motivo 'inactividad' cuando alguien vuelve a
// usar ese token o el mismo usuario vuelve a entrar.
const crypto = require('crypto');
const pool = require('../config/db');

// Minutos sin señal que cierran una sesión. Mientras la página está abierta
// manda un latido cada latidoSegundos(), así que vencer significa, en la
// práctica, "cerró la pestaña o el navegador sin Salir".
function minutos() {
  const n = Number(process.env.SESION_MINUTOS || 15);
  return Number.isInteger(n) && n > 0 && n <= 24 * 60 ? n : 15;
}

// Cada cuánto la página avisa que sigue abierta (POST /auth/latido). Tiene que
// entrar varias veces en minutos(): como mucho, un tercio.
function latidoSegundos() {
  const n = Number(process.env.SESION_LATIDO_S || 300);
  const max = Math.floor((minutos() * 60) / 3);
  return Number.isInteger(n) && n >= 30 ? Math.min(n, max) : Math.min(300, max);
}
// La última actividad se guarda como mucho una vez por minuto por sesión
const ACTIVIDAD_CADA_S = 60;
const APLICACION = 'impo';

const nuevoId = () => crypto.randomBytes(16).toString('hex');

// Abre la sesión de un usuario: cierra la que tuviera abierta (en otro equipo)
// y controla el máximo de conexiones de su empresa. Todo en una transacción
// que bloquea la fila de la empresa: dos ingresos simultáneos no pueden
// ocupar el mismo último lugar.
// Devuelve { id } o lanza un error con .sinLugar = { usadas, max }.
async function abrir({ usuario, ip, navegador }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[empresa]] = await conn.query(
      'SELECT MaxConexiones AS max FROM empresa WHERE IdEmpresa = ? FOR UPDATE', [usuario.empresa]);
    await conn.query(
      `UPDATE sesiones SET CerradaEn = NOW(),
         Motivo = IF(UltimaActividad < NOW() - INTERVAL ? MINUTE, 'inactividad', 'otro_ingreso')
       WHERE IdUsuario = ? AND CerradaEn IS NULL`, [minutos(), usuario.id]);
    const cuenta = usuario.rol !== 'general';
    const max = empresa && empresa.max !== null ? Number(empresa.max) : null;
    if (cuenta && max !== null) {
      const [[{ n }]] = await conn.query(
        `SELECT COUNT(*) AS n FROM sesiones
          WHERE IdEmpresa = ? AND Cuenta = 1 AND CerradaEn IS NULL AND UltimaActividad >= NOW() - INTERVAL ? MINUTE`,
        [usuario.empresa, minutos()]);
      if (Number(n) >= max) {
        const err = new Error('sin lugar');
        err.sinLugar = { usadas: Number(n), max };
        throw err;
      }
    }
    const id = nuevoId();
    await conn.query(
      `INSERT INTO sesiones (IdSesion, IdUsuario, IdEmpresa, Cuenta, Aplicacion, Ip, Navegador)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, usuario.id, usuario.empresa, cuenta ? 1 : 0, APLICACION,
        ip ? String(ip).slice(0, 45) : null, navegador ? String(navegador).slice(0, 200) : null]);
    await conn.commit();
    return { id };
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

// Controla la sesión de un pedido. Devuelve { ok: true } o { ok: false, motivo }.
// Si venció, la cierra con 'inactividad'. Si sigue, renueva la actividad.
async function controlar(id, idUsuario) {
  const [[s]] = await pool.query(
    `SELECT IdUsuario AS usuario, CerradaEn AS cerrada, Motivo AS motivo,
            UltimaActividad < NOW() - INTERVAL ? MINUTE AS vencida,
            UltimaActividad < NOW() - INTERVAL ? SECOND AS renovar
       FROM sesiones WHERE IdSesion = ?`, [minutos(), ACTIVIDAD_CADA_S, String(id || '')]);
  if (!s || String(s.usuario) !== String(idUsuario)) return { ok: false, motivo: 'no_existe' };
  if (s.cerrada) return { ok: false, motivo: s.motivo || 'cerrada' };
  if (Number(s.vencida)) {
    await cerrar(id, 'inactividad');
    return { ok: false, motivo: 'inactividad' };
  }
  if (Number(s.renovar)) {
    await pool.query('UPDATE sesiones SET UltimaActividad = NOW() WHERE IdSesion = ? AND CerradaEn IS NULL', [id]);
  }
  return { ok: true };
}

async function cerrar(id, motivo) {
  const [r] = await pool.query(
    'UPDATE sesiones SET CerradaEn = NOW(), Motivo = ? WHERE IdSesion = ? AND CerradaEn IS NULL', [motivo, id]);
  return r.affectedRows === 1;
}

// Al desactivar, bloquear, cambiarle la clave o borrar a un usuario
async function cerrarDeUsuario(idUsuario, motivo) {
  const [r] = await pool.query(
    'UPDATE sesiones SET CerradaEn = NOW(), Motivo = ? WHERE IdUsuario = ? AND CerradaEn IS NULL', [motivo, idUsuario]);
  return r.affectedRows;
}

// Al desactivar una empresa (los generales siguen: no dependen de su empresa)
async function cerrarDeEmpresa(idEmpresa, motivo) {
  const [r] = await pool.query(
    'UPDATE sesiones SET CerradaEn = NOW(), Motivo = ? WHERE IdEmpresa = ? AND Cuenta = 1 AND CerradaEn IS NULL',
    [motivo, idEmpresa]);
  return r.affectedRows;
}

// Sesiones vigentes, para la lista de conexiones. Sin empresa: todas.
async function listarVigentes({ empresa } = {}) {
  const where = ['s.CerradaEn IS NULL', 's.UltimaActividad >= NOW() - INTERVAL ? MINUTE'];
  const valores = [minutos()];
  if (empresa) { where.push('s.IdEmpresa = ?'); valores.push(empresa); }
  const [rows] = await pool.query(
    `SELECT s.IdSesion AS id, s.IdUsuario AS id_usuario, u.Usuario AS usuario, u.Nombre AS nombre, u.Rol AS rol,
            s.IdEmpresa AS empresa, e.Nombre AS empresa_nombre, s.Cuenta = 1 AS cuenta, s.Aplicacion AS aplicacion,
            s.CreadaEn AS desde, s.UltimaActividad AS ultima_actividad, s.Ip AS ip, s.Navegador AS navegador
       FROM sesiones s
       JOIN usuarios u ON u.IdUsuario = s.IdUsuario
       LEFT JOIN empresa e ON e.IdEmpresa = s.IdEmpresa
      WHERE ${where.join(' AND ')}
      ORDER BY e.Nombre, s.UltimaActividad DESC`, valores);
  return rows.map((r) => ({ ...r, cuenta: Boolean(r.cuenta) }));
}

async function buscar(id) {
  const [[s]] = await pool.query(
    'SELECT IdSesion AS id, IdUsuario AS id_usuario, IdEmpresa AS empresa, CerradaEn AS cerrada FROM sesiones WHERE IdSesion = ?',
    [String(id || '')]);
  return s || null;
}

// Sesiones vigentes que ocupan lugar, por empresa (para la lista de empresas)
const SQL_EN_USO = (alias) => `(SELECT COUNT(*) FROM sesiones s WHERE s.IdEmpresa = ${alias}.IdEmpresa AND s.Cuenta = 1
  AND s.CerradaEn IS NULL AND s.UltimaActividad >= NOW() - INTERVAL ${minutos()} MINUTE)`;

async function purgar(dias) {
  const [r] = await pool.query('DELETE FROM sesiones WHERE CerradaEn < NOW() - INTERVAL ? DAY', [dias]);
  return r.affectedRows;
}

module.exports = {
  abrir, controlar, cerrar, cerrarDeUsuario, cerrarDeEmpresa, listarVigentes, buscar, purgar, minutos, latidoSegundos,
  SQL_EN_USO,
};
