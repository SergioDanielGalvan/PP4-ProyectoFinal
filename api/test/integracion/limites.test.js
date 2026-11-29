// Límites por empresa (db/11_limites.sql): tope de usuarios activos y bloqueo
// por claves erróneas seguidas. Usa su propia empresa de prueba (ver ayuda.js).
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const {
  app, pool, request, PREFIJO, sufijo, sinBase, prepararAdmin, prepararEmpresaPrueba, EMPRESA_LIMITES, limpiar,
} = require('./ayuda');

const ADMIN_L = { usuario: `${PREFIJO}adminl_${sufijo}`, clave: 'Admin-limites-123' };
const USR = (n) => ({ usuario: `${PREFIJO}lim${n}_${sufijo}`, clave: `Clave-limite-${n}-xyz` });

describe('Límites por empresa: tope de usuarios y bloqueo por claves erróneas', { skip: sinBase }, () => {
  let general;
  let adminL;
  const con = (token) => ({ Authorization: `Bearer ${token}` });
  const login = (u, clave = u.clave) => request(app).post('/api/auth/login').send({ usuario: u.usuario, clave });
  const empresa = (datos) => request(app).patch(`/api/empresas/${EMPRESA_LIMITES}`).set(con(general)).send(datos);
  const alta = (token, u, extra = {}) => request(app).post('/api/auth/usuarios').set(con(token))
    .send({ usuario: u.usuario, nombre: 'Prueba límites', clave: u.clave, rol: 'consulta', ...extra });
  const buscar = async (u) => (await request(app).get('/api/auth/usuarios').set(con(general)).expect(200)).body
    .find((x) => x.usuario === u.usuario);

  before(async () => {
    await limpiar();
    general = await prepararAdmin();
    await prepararEmpresaPrueba(EMPRESA_LIMITES);
    await alta(general, ADMIN_L, { rol: 'admin', empresa: EMPRESA_LIMITES }).expect(201);
    adminL = (await login(ADMIN_L).expect(200)).body.token;
  });
  after(async () => { await limpiar(); await pool.end(); });

  test('los límites se validan y sólo los cambia el administrador general', async () => {
    await empresa({ max_intentos: 0 }).expect(400);
    await empresa({ max_usuarios: 'muchos' }).expect(400);
    await empresa({ max_intentos: 51 }).expect(400);
    await request(app).patch(`/api/empresas/${EMPRESA_LIMITES}`).set(con(adminL)).send({ max_usuarios: 99 }).expect(403);
    let r = await empresa({ max_usuarios: 4, max_intentos: 3 }).expect(200);
    assert.equal(r.body.max_usuarios, 4);
    assert.equal(r.body.max_intentos, 3);
    r = await empresa({ max_usuarios: '' }).expect(200);   // vacío = sin tope
    assert.equal(r.body.max_usuarios, null);
    assert.equal(r.body.max_intentos, 3);
  });

  test('al llegar al máximo de claves erróneas el usuario queda bloqueado, aun con la clave correcta', async () => {
    const u = USR(1);
    await empresa({ max_intentos: 3 }).expect(200);
    await alta(adminL, u).expect(201);
    const tokenPrevio = (await login(u).expect(200)).body.token;

    await login(u, 'equivocada-1').expect(401);
    await login(u, 'equivocada-2').expect(401);
    const r = await login(u, 'equivocada-3').expect(423);
    assert.match(r.body.error, /bloqueado/);
    await login(u).expect(423);                                         // ni con la correcta
    await request(app).get('/api/auth/yo').set(con(tokenPrevio)).expect(401);   // su sesión abierta se cierra

    const visto = await buscar(u);
    assert.equal(visto.bloqueado, true);
    assert.equal(visto.intentos_fallidos, 3);
  });

  test('el administrador de la empresa lo desbloquea y el contador vuelve a cero', async () => {
    const u = USR(1);
    const { id } = await buscar(u);
    const r = await request(app).patch(`/api/auth/usuarios/${id}`).set(con(adminL)).send({ desbloquear: true }).expect(200);
    assert.equal(r.body.bloqueado, false);
    assert.equal(r.body.intentos_fallidos, 0);
    await login(u).expect(200);
    await request(app).patch(`/api/auth/usuarios/${id}`).set(con(adminL)).send({ desbloquear: 'si' }).expect(400);
  });

  test('entrar bien reinicia el contador: los errores tienen que ser seguidos', async () => {
    const u = USR(1);
    await login(u, 'equivocada-a').expect(401);
    await login(u, 'equivocada-b').expect(401);
    await login(u).expect(200);
    await login(u, 'equivocada-c').expect(401);
    await login(u, 'equivocada-d').expect(401);
    assert.equal((await buscar(u)).bloqueado, false);
    await login(u).expect(200);
  });

  test('sin máximo de intentos la empresa no bloquea', async () => {
    const u = USR(1);
    await empresa({ max_intentos: null }).expect(200);
    for (let i = 0; i < 4; i += 1) await login(u, `equivocada-${i}`).expect(401);
    assert.equal((await buscar(u)).bloqueado, false);
    await login(u).expect(200);
    await empresa({ max_intentos: 5 }).expect(200);
  });

  test('con el tope de usuarios activos alcanzado no se puede dar de alta ni activar otro', async () => {
    // activos: ADMIN_L y USR(1) → tope 3 deja lugar para uno más
    await empresa({ max_usuarios: 3 }).expect(200);
    await alta(adminL, USR(2)).expect(201);
    const r = await alta(adminL, USR(3)).expect(409);
    assert.match(r.body.error, /tope es 3/);

    // desactivar uno libera el lugar; reactivarlo con el tope lleno no se puede
    const { id: id2 } = await buscar(USR(2));
    await request(app).patch(`/api/auth/usuarios/${id2}`).set(con(adminL)).send({ activo: false }).expect(200);
    await alta(adminL, USR(3)).expect(201);
    await request(app).patch(`/api/auth/usuarios/${id2}`).set(con(adminL)).send({ activo: true }).expect(409);

    // pasar a esta empresa un usuario activo de otra también cuenta
    const otro = USR(4);
    await alta(general, otro, { empresa: 1 }).expect(201);
    const { id: id4 } = await buscar(otro);
    await request(app).patch(`/api/auth/usuarios/${id4}`).set(con(general)).send({ empresa: EMPRESA_LIMITES }).expect(409);

    // el general ve el tope y los activos en la lista de empresas
    const e = (await request(app).get('/api/empresas').set(con(general)).expect(200)).body.find((x) => x.id === EMPRESA_LIMITES);
    assert.equal(e.max_usuarios, 3);
    assert.equal(e.usuarios_activos, 3);
    // y el administrador de la empresa ve su tope
    const yo = (await request(app).get('/api/auth/yo').set(con(adminL)).expect(200)).body;
    assert.equal(yo.empresa_max_usuarios, 3);
  });
});
