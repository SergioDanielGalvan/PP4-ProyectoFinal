// Validación del CUIT de una empresa (11 dígitos y dígito verificador) y de sus límites
const test = require('node:test');
const assert = require('node:assert/strict');
const { cuitValido, limite, controlarConexiones } = require('../../src/controllers/empresas.controller');
const pool = require('../../src/config/db');

test.after(() => pool.end());   // el controlador abre el pool al cargarse

test('acepta un CUIT válido, con o sin guiones, y lo guarda sin guiones', () => {
  assert.equal(cuitValido('30-71234567-1'), '30712345671');
  assert.equal(cuitValido('20123456786'), '20123456786');
  assert.equal(cuitValido(''), null, 'el CUIT es opcional');
});

test('rechaza un CUIT mal escrito o con el dígito verificador equivocado', () => {
  for (const malo of ['30-7123456-1', '3071234567X', '30-71234567-2']) {
    assert.throws(() => cuitValido(malo), { status: 400 }, malo);
  }
});

test('límites: vacío o null es sin límite; sin enviar, no se cambia', () => {
  assert.equal(limite(undefined, 'max_usuarios'), undefined);
  assert.equal(limite(null, 'max_usuarios'), null);
  assert.equal(limite('', 'max_intentos'), null);
  assert.equal(limite('5', 'max_intentos'), 5);
  assert.equal(limite(100000, 'max_usuarios'), 100000);
});

test('límites: rechaza cero, negativos, decimales, texto y valores fuera de rango', () => {
  for (const [v, campo] of [[0, 'max_intentos'], [-1, 'max_usuarios'], [2.5, 'max_usuarios'], ['diez', 'max_intentos'], [51, 'max_intentos'], [100001, 'max_usuarios']]) {
    assert.throws(() => limite(v, campo), { status: 400 }, `${campo}=${v}`);
  }
});

test('conexiones simultáneas: no pueden superar el tope de usuarios, salvo que alguno sea sin límite', () => {
  assert.doesNotThrow(() => controlarConexiones(3, 5));
  assert.doesNotThrow(() => controlarConexiones(5, 5));
  assert.doesNotThrow(() => controlarConexiones(10, null));
  assert.doesNotThrow(() => controlarConexiones(null, 2));
  assert.throws(() => controlarConexiones(6, 5), { status: 400 });
});
