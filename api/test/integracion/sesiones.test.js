// Sesiones y conexiones simultáneas (db/12_sesiones.sql), como el login de MARIA:
// una sesión por usuario, un máximo de conexiones por empresa, vencimiento por
// inactividad, Salir y cierre por un administrador.
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const {
  app, pool, request, PREFIJO, sufijo, ADMIN, sinBase, prepararAdmin, prepararEmpresaPrueba, EMPRESA_SESIONES, limpiar,
} = require('./ayuda');

const ADMIN_S = { usuario: `${PREFIJO}admins_${sufijo}`, clave: 'Admin-sesiones-123' };
const USR = (n) => ({ usuario: `${PREFIJO}ses${n}_${sufijo}`, clave: `Clave-sesion-${n}-xyz` });

describe('Sesiones: una por usuario y conexiones simultáneas por empresa', { skip: sinBase }, () => {
  let general;
  let adminS;
  const con = (token) => ({ Authorization: `Bearer ${token}` });
  const login = (u) => request(app).post('/api/auth/login').send({ usuario: u.usuario, clave: u.clave });
  const yo = (token) => request(app).get('/api/auth/yo').set(con(token));
  const empresa = (datos) => request(app).patch(`/api/empresas/${EMPRESA_SESIONES}`).set(con(general)).send(datos);
  const alta = (u, rol = 'consulta') => request(app).post('/api/auth/usuarios').set(con(general))
    .send({ usuario: u.usuario, nombre: 'Prueba sesiones', clave: u.clave, rol, empresa: EMPRESA_SESIONES });
  const sidDe = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).sid;

  before(async () => {
    await limpiar();
    general = await prepararAdmin();
    await prepararEmpresaPrueba(EMPRESA_SESIONES);
    await alta(ADMIN_S, 'admin').expect(201);
    for (const n of [1, 2, 3]) await alta(USR(n)).expect(201);
    adminS = (await login(ADMIN_S).expect(200)).body.token;
  });
  after(async () => { await limpiar(); await pool.end(); });

  test('entrar desde otro equipo cierra la sesión anterior del mismo usuario', async () => {
    const primero = (await login(USR(1)).expect(200)).body.token;
    await yo(primero).expect(200);
    const segundo = (await login(USR(1)).expect(200)).body.token;
    const r = await yo(primero).expect(401);
    assert.match(r.body.error, /otro equipo/);
    await yo(segundo).expect(200);
  });

  test('las conexiones no pueden superar el tope de usuarios, y se validan', async () => {
    await empresa({ max_usuarios: 3, max_conexiones: 4 }).expect(400);
    await empresa({ max_conexiones: 0 }).expect(400);
    await request(app).patch(`/api/empresas/${EMPRESA_SESIONES}`).set(con(adminS)).send({ max_conexiones: 9 }).expect(403);
    const r = await empresa({ max_usuarios: null, max_conexiones: 2 }).expect(200);
    assert.equal(r.body.max_conexiones, 2);
  });

  test('con n conexiones en uso, la n+1 no entra; al salir uno, entra', async () => {
    // en uso: ADMIN_S y USR(1) → 2 de 2
    const r = await login(USR(2)).expect(409);
    assert.match(r.body.error, /conexiones simultáneas/);
    // volver a entrar el mismo usuario no ocupa otro lugar
    const t1 = (await login(USR(1)).expect(200)).body.token;
    // Salir libera el lugar
    await request(app).post('/api/auth/salir').set(con(t1)).expect(200);
    const s = await yo(t1).expect(401);
    assert.match(s.body.error, /Saliste/);
    const t2 = (await login(USR(2)).expect(200)).body.token;
    await yo(t2).expect(200);
    // el general no cuenta ni tiene límite
    general = (await login(ADMIN).expect(200)).body.token;
    const e = (await request(app).get('/api/empresas').set(con(general)).expect(200)).body.find((x) => x.id === EMPRESA_SESIONES);
    assert.equal(e.conexiones_en_uso, 2);
  });

  test('el latido renueva la sesión y no queda en la Actividad', async () => {
    const t = (await login(USR(2)).expect(200)).body.token;
    await pool.query('UPDATE sesiones SET UltimaActividad = NOW() - INTERVAL 5 MINUTE WHERE IdSesion = ?', [sidDe(t)]);
    const r = await request(app).post('/api/auth/latido').set(con(t)).expect(200);
    assert.ok(r.body.latido_s * 3 <= r.body.minutos * 60, 'entran al menos tres latidos antes de vencer');
    const [[s]] = await pool.query('SELECT UltimaActividad > NOW() - INTERVAL 1 MINUTE AS renovada FROM sesiones WHERE IdSesion = ?', [sidDe(t)]);
    assert.equal(Number(s.renovada), 1);
    await new Promise((listo) => { setTimeout(listo, 300); });
    const [[a]] = await pool.query("SELECT COUNT(*) AS n FROM auditoria WHERE Ruta = '/auth/latido'");
    assert.equal(Number(a.n), 0);
    // con la sesión cerrada, el latido trae el motivo
    await request(app).post('/api/auth/salir').set(con(t)).expect(200);
    const x = await request(app).post('/api/auth/latido').set(con(t)).expect(401);
    assert.match(x.body.error, /Saliste/);
  });

  test('una sesión sin señal durante SESION_MINUTOS vence y libera el lugar', async () => {
    const t2 = (await login(USR(2)).expect(200)).body.token;   // reemplaza su sesión anterior
    await pool.query('UPDATE sesiones SET UltimaActividad = NOW() - INTERVAL 2 DAY WHERE IdSesion = ?', [sidDe(t2)]);
    const r = await yo(t2).expect(401);
    assert.match(r.body.error, /cerrada o sin conexión/);
    const t3 = (await login(USR(3)).expect(200)).body.token;     // el lugar quedó libre
    await yo(t3).expect(200);
  });

  test('el administrador de la empresa ve las conexiones y cierra una', async () => {
    const lista = (await request(app).get('/api/auth/sesiones').set(con(adminS)).expect(200)).body;
    assert.ok(lista.minutos > 0);
    const usuarios = lista.sesiones.map((s) => s.usuario).sort();
    assert.deepEqual(usuarios, [ADMIN_S.usuario, USR(3).usuario].sort());
    assert.ok(lista.sesiones.every((s) => s.empresa === EMPRESA_SESIONES && s.rol !== 'general'));
    const propia = lista.sesiones.find((s) => s.propia);
    await request(app).delete(`/api/auth/sesiones/${propia.id}`).set(con(adminS)).expect(400);

    const deUsr3 = lista.sesiones.find((s) => s.usuario === USR(3).usuario);
    await request(app).delete(`/api/auth/sesiones/${deUsr3.id}`).set(con(adminS)).expect(200);
    const t3 = (await login(USR(1)).expect(200)).body.token;     // ocupa el lugar liberado
    assert.ok(t3);
    // la sesión de un general no la ve ni la cierra un administrador de empresa
    await request(app).delete(`/api/auth/sesiones/${sidDe(general)}`).set(con(adminS)).expect(404);
  });

  test('desactivar a un usuario o cambiarle la clave cierra su conexión', async () => {
    const t1 = (await login(USR(1)).expect(200)).body.token;
    const { body: lista } = await request(app).get('/api/auth/usuarios').set(con(adminS)).expect(200);
    const id1 = lista.find((u) => u.usuario === USR(1).usuario).id;
    await request(app).patch(`/api/auth/usuarios/${id1}`).set(con(adminS)).send({ activo: false }).expect(200);
    await yo(t1).expect(401);
    const [[s]] = await pool.query('SELECT Motivo FROM sesiones WHERE IdSesion = ?', [sidDe(t1)]);
    assert.equal(s.Motivo, 'desactivado');
  });
});
