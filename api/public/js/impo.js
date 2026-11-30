const API = '/api/impo';
const $ = (sel) => document.querySelector(sel);

const fmtNum = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
const fmtUsd = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'USD' });
const fmtImporte = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const importe = (v) => (v === null || v === undefined ? '' : fmtImporte.format(v));
const num = (v) => (v === null || v === undefined ? '' : fmtNum.format(v));
const usd = (v) => (v === null || v === undefined ? '' : fmtUsd.format(v));

// Escapa texto que viene de la base antes de meterlo en el HTML
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const codigo = (cod, desc) => (desc ? `${esc(desc)} <span class="codigo">${esc(cod)}</span>` : `<span class="codigo">${esc(cod)}</span>`);

// ---------- sesión (JWT) ----------
// El token se guarda en localStorage y va en cada pedido. Si la API responde 401
// (AUTH_ENABLED=true o token vencido) se pide usuario y clave y se repite el pedido.
const CLAVE_TOKEN = 'comex_token';
const leerToken = () => { try { return localStorage.getItem(CLAVE_TOKEN); } catch { return null; } };
const guardarToken = (t) => { try { t ? localStorage.setItem(CLAVE_TOKEN, t) : localStorage.removeItem(CLAVE_TOKEN); } catch { /* sin storage */ } };
let tokenEnMemoria = leerToken();
let usuarioActual = null;
let loginPendiente = null;

// ---------- latido de la sesión ----------
// Mientras la página está abierta avisa cada latido_s segundos (300) que sigue acá:
// así una pestaña cerrada sin Salir libera su lugar a los 15 minutos, y esta
// pantalla se entera en minutos si la sesión se cerró (otro equipo, un
// administrador). Si la API responde 401, vuelve al ingreso con el motivo.
let latidoTimer = null;
let latidoEnCurso = false;
function detenerLatido() {
  if (latidoTimer) clearInterval(latidoTimer);
  latidoTimer = null;
}
function iniciarLatido(segundos) {
  detenerLatido();
  if (!tokenEnMemoria) return;
  latidoTimer = setInterval(async () => {
    if (latidoEnCurso || loginPendiente || !tokenEnMemoria) return;
    latidoEnCurso = true;
    try {
      const r = await fetch('/api/auth/latido', { method: 'POST', headers: { Authorization: `Bearer ${tokenEnMemoria}` } });
      if (r.status === 401) {
        const motivo = (await r.json().catch(() => ({}))).error || '';
        tokenEnMemoria = null;
        guardarToken(null);
        mostrarSesion(null);
        pedirLogin(motivo).catch(() => {});
      }
    } catch { /* sin red: el próximo latido vuelve a probar */ } finally {
      latidoEnCurso = false;
    }
  }, Math.max(30, Number(segundos) || 300) * 1000);
}

function mostrarSesion(usuario) {
  // Pestañas según el rol (la API igual lo controla):
  //   general  todo: empresas, usuarios y actividad de todas, períodos
  //   admin    usuarios y actividad de su empresa
  //   consulta sólo las consultas
  const rol = usuario && usuario.rol;
  const esGeneral = rol === 'general';
  const esAdmin = esGeneral || rol === 'admin';
  $('#tab-usuarios').hidden = !esAdmin;
  $('#tab-actividad').hidden = !esAdmin;
  $('#tab-periodos').hidden = !esGeneral;
  $('#tab-empresas').hidden = !esGeneral;
  // Si la pestaña abierta deja de corresponder (cambio de sesión), se vuelve a la primera
  const abierta = document.querySelector('[role="tab"][aria-selected="true"]');
  if (abierta && abierta.hidden) document.querySelector('[role="tab"]:not([hidden])').click();
  usuarioActual = usuario || null;
  if (usuario && tokenEnMemoria) iniciarLatido(usuario.sesion && usuario.sesion.latido_s);
  else detenerLatido();
  const s = $('#sesion');
  s.hidden = false;
  // Sin sesión se ofrece ingresar: con AUTH_ENABLED=false las consultas
  // andan sin login, pero la administración de usuarios lo necesita
  s.innerHTML = usuario
    ? `<span>${esc(usuario.nombre || usuario.usuario)}${usuario.empresa_nombre ? ` <span class="small opacity-75 d-none d-md-inline">· ${esc(usuario.empresa_nombre)}</span>` : ''}</span>
       <button type="button" class="btn btn-sm btn-outline-light" id="mi-clave" title="Cambiar mi clave"><i class="bi bi-key"></i><span class="d-none d-md-inline"> Mi clave</span></button>
       <button type="button" class="btn btn-sm btn-outline-light" id="salir">Salir</button>`
    : '<button type="button" class="btn btn-sm btn-outline-light" id="ingresar">Ingresar</button>';
}

// `motivo`: por qué hay que volver a entrar (la API lo dice en el 401: sesión
// abierta en otro equipo, vencida por inactividad, cerrada por un administrador)
function avisoLogin(texto, tipo) {
  const e = $('#l-error');
  e.classList.toggle('alert-danger', tipo === 'error');
  e.classList.toggle('alert-warning', tipo !== 'error');
  e.textContent = texto;
  e.hidden = !texto;
}

function pedirLogin(motivo = '') {
  if (loginPendiente) return loginPendiente;
  loginPendiente = new Promise((resolve, reject) => {
    const dialogo = $('#login');
    avisoLogin(motivo, 'aviso');
    // Escape cierra el diálogo: el pedido que esperaba el login falla con un mensaje
    dialogo.oncancel = () => { loginPendiente = null; reject(new Error('Hace falta iniciar sesión para ver esto.')); };
    dialogo.showModal();
    $('#f-login').onsubmit = async (e) => {
      e.preventDefault();
      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario: $('#l-usuario').value, clave: $('#l-clave').value }),
      });
      const data = await resp.json();
      if (!resp.ok) { avisoLogin(data.error, 'error'); return; }
      tokenEnMemoria = data.token;
      guardarToken(data.token);
      mostrarSesion({ ...data.usuario, sesion: data.sesion });
      $('#l-clave').value = '';
      dialogo.close();
      loginPendiente = null;
      resolve();
    };
  });
  return loginPendiente;
}

$('#sesion').addEventListener('click', (e) => {
  const boton = e.target.closest('button');
  if (!boton) return;
  if (boton.id === 'ingresar') { pedirLogin().catch(() => {}); return; }
  if (boton.id === 'mi-clave') { abrirCambioClave(); return; }
  if (boton.id !== 'salir') return;
  // Avisarle a la API cierra la sesión y libera el lugar en las conexiones de la empresa
  if (tokenEnMemoria) {
    fetch('/api/auth/salir', { method: 'POST', headers: { Authorization: `Bearer ${tokenEnMemoria}` }, keepalive: true }).catch(() => {});
  }
  tokenEnMemoria = null;
  guardarToken(null);
  mostrarSesion(null);
  location.reload();
});

async function api(ruta, params = {}, reintento = true) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null));
  const headers = tokenEnMemoria ? { Authorization: `Bearer ${tokenEnMemoria}` } : {};
  const resp = await fetch(`${API}${ruta}${qs.size ? `?${qs}` : ''}`, { headers });
  if (resp.status === 401 && reintento) {
    const motivo = tokenEnMemoria ? ((await resp.json().catch(() => ({}))).error || '') : '';
    tokenEnMemoria = null;
    guardarToken(null);
    await pedirLogin(motivo);
    return api(ruta, params, false);
  }
  const data = await resp.json();
  if (!resp.ok) throw new Error(data.error || `Error ${resp.status}`);
  return data;
}

// POST, PATCH y DELETE contra /api (por ejemplo /auth/usuarios). Igual que
// api(): ante un 401 pide login y repite el pedido una vez.
async function enviar(metodo, ruta, cuerpo, reintento = true) {
  const headers = { 'Content-Type': 'application/json' };
  if (tokenEnMemoria) headers.Authorization = `Bearer ${tokenEnMemoria}`;
  const resp = await fetch(`/api${ruta}`, { method: metodo, headers, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  if (resp.status === 401 && reintento) {
    const motivo = tokenEnMemoria ? ((await resp.json().catch(() => ({}))).error || '') : '';
    tokenEnMemoria = null;
    guardarToken(null);
    await pedirLogin(motivo);
    return enviar(metodo, ruta, cuerpo, false);
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const error = new Error(data.error || `Error ${resp.status}`);
    error.status = resp.status;
    throw error;
  }
  return data;
}

// Si ya hay un token guardado, mostrar quién está conectado
if (!tokenEnMemoria) mostrarSesion(null);
if (tokenEnMemoria) {
  fetch('/api/auth/yo', { headers: { Authorization: `Bearer ${tokenEnMemoria}` } })
    .then(async (r) => {
      if (r.ok) { mostrarSesion(await r.json()); return; }
      // La sesión guardada ya no vale (otro equipo, inactividad...): se avisa por qué
      const motivo = r.status === 401 ? ((await r.json().catch(() => ({}))).error || '') : '';
      tokenEnMemoria = null; guardarToken(null); mostrarSesion(null);
      if (motivo) pedirLogin(motivo).catch(() => {});
    })
    .catch(() => {});
}

function mensaje(destino, texto, error = false) {
  destino.innerHTML = `<p class="mensaje${error ? ' error' : ''}">${esc(texto)}</p>`;
}

function tabla(columnas, filas) {
  const th = columnas.map((c) => `<th${c.n ? ' class="n"' : ''}>${c.titulo}</th>`).join('');
  return `<div class="tabla"><table><thead><tr>${th}</tr></thead><tbody>${filas.join('')}</tbody></table></div>`;
}

const periodo = () => $('#periodo').value;
// Las descripciones NCM del KIT llegan a 1.500 caracteres: se muestra el comienzo
const corto = (t, n = 110) => (t && t.length > n ? `${t.slice(0, n).trim()}…` : t || '');
const mes = (p) => `${String(p).slice(4)}/${String(p).slice(0, 4)}`;

// ---------- pestañas ----------
document.querySelectorAll('[role="tab"]').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('[role="tab"]').forEach((t) => t.setAttribute('aria-selected', t === tab));
    document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.id !== tab.dataset.panel; });
    if (tab.dataset.panel === 'p-tablero' && tbEstado.periodo !== periodo()) cargarTablero();
    if (tab.dataset.panel === 'p-despacho' && !listaEstado.cargada) cargarLista();
    if (tab.dataset.panel === 'p-triangulaciones') cargarTriangulaciones();
    if (tab.dataset.panel === 'p-importadores' && (!impEstado.cargada || impEstado.periodo !== periodo())) cargarImportadores();
    if (tab.dataset.panel === 'p-matriz' && !matrizEstado.cargada) cargarMatriz();
    if (tab.dataset.panel === 'p-usuarios') cargarUsuarios();
    if (tab.dataset.panel === 'p-actividad') abrirActividad();
    if (tab.dataset.panel === 'p-periodos') cargarPeriodosAdmin();
    if (tab.dataset.panel === 'p-empresas') cargarEmpresas();
  });
});

// ---------- periodos ----------
async function cargarPeriodos() {
  try {
    const periodos = await api('/periodos');
    // Al recargar (después de borrar un mes) se rehace la lista, menos "Todos"
    const elegido = $('#periodo').value;
    $('#periodo').querySelectorAll('option:not([value=""])').forEach((o) => o.remove());
    for (const p of periodos) {
      const texto = `${mes(p.periodo)} (${num(p.caratulas)} despachos)`;
      $('#periodo').insertAdjacentHTML('beforeend', `<option value="${p.periodo}">${texto}</option>`);
    }
    $('#periodo').value = periodos.some((p) => String(p.periodo) === elegido) ? elegido : '';
  } catch (err) {
    mensaje($('#r-lista'), `No se pudo conectar con la API: ${err.message}`, true);
  }
}

$('#periodo').addEventListener('change', () => {
  if (listaEstado.cargada) cargarLista();
  const activo = document.querySelector('[aria-selected="true"]').dataset.panel;
  if (activo === 'p-triangulaciones') cargarTriangulaciones();
  if (activo === 'p-tablero') cargarTablero();
  if (activo === 'p-importadores') cargarImportadores();
});

// ---------- despacho ----------
function nroEnCasillas(nro) {
  const partes = [
    [nro.slice(0, 2), 'Año'], [nro.slice(2, 5), 'Aduana'], [nro.slice(5, 9), 'Subrégimen'],
    [nro.slice(9, 15), 'Número'], [nro.slice(15), 'Verificador'],
  ];
  return `<div class="nro" aria-label="Despacho ${nro}">${partes.map(([v, t]) => `<span title="${t}">${esc(v)}</span>`).join('')}</div>`;
}

// El detalle se muestra en un panel lateral (offcanvas de Bootstrap): la lista
// de despachos queda atrás con sus filtros, su orden y su posición.
const panelDespacho = () => bootstrap.Offcanvas.getOrCreateInstance($('#oc-despacho'));
let pedidoDespacho = 0;

async function mostrarDespacho(nro) {
  const destino = $('#r-despacho');
  const pedido = ++pedidoDespacho;    // al pasar rápido de uno a otro, gana el último
  $('#oc-titulo').textContent = nro;
  actualizarNavegacion(nro);
  destino.innerHTML = '<p class="nota">Buscando el despacho…</p>';
  panelDespacho().show();
  try {
    const d = await api(`/despachos/${encodeURIComponent(nro)}`);
    if (pedido !== pedidoDespacho) return;
    $('#oc-titulo').textContent = `Despacho ${d.nro_despacho}`;
    // FOB por ítem viene en USD; FOB total, en la divisa de la factura
    const fobItems = d.items.reduce((s, it) => s + (it.fob_usd || 0), 0);
    const enDolares = d.divisa === 'DOL';
    const faltante = enDolares ? (d.fob_total_divisa || 0) - fobItems : 0;
    const salteados = d.items.length < Math.max(...d.items.map((it) => it.item));
    const filas = d.items.flatMap((it) => [
      `<tr>
        <td class="n">${it.item}</td>
        <td class="codigo">${esc(it.ncm)}</td>
        <td class="desc" title="${esc(it.ncm_desc)}">${esc(corto(it.ncm_desc))}</td>
        <td>${codigo(it.pais_origen, it.pais_origen_desc)}</td>
        <td class="n">${num(it.cantidad)} ${esc(it.unidad_desc || it.unidad)}</td>
        <td class="n">${usd(it.valor_unitario)}</td>
        <td class="n">${usd(it.fob_usd)}</td>
      </tr>`,
      `<tr class="aranceles"><td></td><td colspan="6">${
        it.aranceles.map((a) => `${esc(a.concepto_desc || a.concepto)}: ${importe(a.monto)}`).join(' · ')
          || (d.sin_liquidacion ? 'Liquidación no cargada para este período' : 'Sin aranceles')
      }</td></tr>`,
    ]);
    destino.innerHTML = `
      <div class="despacho-barra-superior">
        ${nroEnCasillas(d.nro_despacho)}
        <div class="despacho-acciones">
          <button type="button" id="b-exportar-excel" class="btn-secundario">Exportar (CSV)</button>
          <button type="button" id="b-imprimir" class="btn-secundario">Imprimir</button>
        </div>
      </div>
      <dl class="datos">
        <div><dt>Importador</dt><dd>${esc(d.importador)}</dd></div>
        <div><dt>Periodo</dt><dd>${esc(mes(d.periodo))}</dd></div>
        <div><dt>Destinación</dt><dd>${esc(d.destinacion_desc || d.destinacion)}</dd></div>
        <div><dt>Aduana</dt><dd>${codigo(d.aduana, d.aduana_desc)}</dd></div>
        <div><dt>Procedencia</dt><dd>${codigo(d.pais_procedencia, d.pais_procedencia_desc)}</dd></div>
        <div><dt>Medio de transporte</dt><dd>${esc(d.medio_transporte_desc || d.medio_transporte)}</dd></div>
        <div><dt>Divisa de la factura</dt><dd>${codigo(d.divisa, d.divisa_desc)}</dd></div>
        <div><dt>FOB total factura</dt><dd>${esc(d.divisa_abrev || d.divisa)} ${importe(d.fob_total_divisa)}</dd></div>
      </dl>
      ${tabla([
        { titulo: 'Ítem', n: true }, { titulo: 'NCM' }, { titulo: 'Mercadería' },
        { titulo: 'Origen' }, { titulo: 'Cantidad', n: true }, { titulo: 'Valor unitario', n: true },
        { titulo: 'FOB', n: true },
      ], filas).replace('<div class="tabla">', '<div class="tabla grilla-scroll">')}
      <p class="nota small">${d.items.length} ${d.items.length === 1 ? 'ítem' : 'ítems'}</p>
      ${faltante > 1 ? `<p class="mensaje">Los ítems suman ${usd(fobItems)} contra un FOB total de ${usd(d.fob_total_divisa)}: ${usd(faltante)} corresponden a ítems que no vienen en el archivo.</p>`
        : salteados ? '<p class="mensaje">Hay números de ítem salteados: esos ítems no vienen en el archivo.</p>' : ''}`;
        // Evento Imprimir
    const btnImp = document.getElementById('b-imprimir');
    if (btnImp) {
      btnImp.onclick = () => window.print();
    }

    // Evento Exportar Excel
    const btnXls = document.getElementById('b-exportar-excel');
    if (btnXls) {
      btnXls.onclick = () => {
        const lineas = [
          ['Despacho', d.nro_despacho],
          ['Importador', d.importador],
          ['Periodo', mes(d.periodo)],
          ['Destinacion', d.destinacion_desc || d.destinacion],
          ['Aduana', d.aduana + ' - ' + (d.aduana_desc || '')],
          ['Procedencia', d.pais_procedencia + ' - ' + (d.pais_procedencia_desc || '')],
          ['Divisa', d.divisa],
          ['FOB Total', d.fob_total_divisa],
          [],
          ['Item', 'NCM', 'Mercaderia', 'Origen', 'Cantidad', 'Unidad', 'Valor Unitario USD', 'FOB USD']
        ];

        (d.items || []).forEach((it) => {
          lineas.push([
            it.item,
            it.ncm,
            String(it.ncm_desc || '').split('"').join('""').split('\n').join(' '),
            it.pais_origen_desc || it.pais_origen,
            importe(it.cantidad),
            it.unidad_desc || it.unidad,
            importe(it.valor_unitario),
            importe(it.fob_usd)
          ]);
        });

        const csv = '\uFEFF' + lineas.map((r) => r.map((c) => '"' + (c ?? '') + '"').join(';')).join('\r\n');
        const enlace = document.createElement('a');
        enlace.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
        enlace.download = 'Despacho_' + d.nro_despacho + '.csv';
        document.body.appendChild(enlace);
        enlace.click();
        document.body.removeChild(enlace);
        setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
      };
    }
  } catch (err) {
    if (pedido === pedidoDespacho) mensaje(destino, err.message, true);
  }
}

$('#oc-despacho').addEventListener('show.bs.offcanvas', () => document.body.classList.add('con-despacho'));
$('#oc-despacho').addEventListener('hidden.bs.offcanvas', () => {
  document.body.classList.remove('con-despacho');
  document.querySelectorAll('#r-lista tr.actual').forEach((t) => t.classList.remove('actual'));
});

$('#f-despacho').addEventListener('submit', (e) => {
  e.preventDefault();
  const nro = $('#nro').value.trim().toUpperCase();
  $('#nro-aviso').textContent = nro ? '' : 'Escribí el número de despacho, por ejemplo 26001IC04151676V (la letra final es opcional).';
  if (nro) mostrarDespacho(nro);
});
$('#b-limpiar').addEventListener('click', () => {
  $('#nro').value = '';
  $('#nro').focus();
});

// ---------- lista de despachos ----------
// Filtros por año, aduana, destinación e importador; orden por número de
// despacho, período o importador; carga por partes al bajar en la grilla.
// Por defecto, por número de mayor a menor: dentro de una aduana, los últimos
// registrados primero (ARCA publica el mes, no la fecha exacta).
const LISTA_COLUMNAS = [
  { orden: 'despacho', titulo: 'Despacho' }, { titulo: 'Destinación' }, { titulo: 'Aduana' },
  { orden: 'periodo', titulo: 'Período' }, { orden: 'importador', titulo: 'Importador' },
  { titulo: 'Ítems', n: true }, { titulo: 'FOB total factura', n: true },
];
const listaEstado = { extra: null, cargada: false, orden: 'despacho', dir: 'desc', filtros: {}, filas: [], total: 0, pagina: 0, pedido: 0, cargando: false, observador: null, filtrosListos: false };

function filaLista(d) {
  return `<tr class="fila-clic" data-nro="${esc(d.nro_despacho)}" title="Ver el detalle">
    <td class="codigo">${esc(d.nro_despacho)}</td>
    <td class="codigo">${esc(d.destinacion)}</td>
    <td>${codigo(d.aduana, d.aduana_desc)}</td>
    <td>${esc(mes(d.periodo))}</td>
    <td>${esc(d.importador)}</td>
    <td class="n">${num(d.items)}</td>
    <td class="n">${esc(d.divisa === 'DOL' ? 'US$' : (d.divisa_abrev || d.divisa))} ${importe(d.fob_total_divisa)}</td>
  </tr>`;
}

function prepararFiltrosLista() {
  if (listaEstado.filtrosListos) return;
  listaEstado.filtrosListos = true;
  // Años: los dos dígitos del número de despacho; el actual y los tres anteriores
  const actual = new Date().getFullYear() % 100;
  $('#li-anio').insertAdjacentHTML('beforeend', [0, 1, 2, 3].map((k) => `<option value="${actual - k}">20${actual - k}</option>`).join(''));
  obtenerCatalogos().then((c) => {
    $('#li-aduana').insertAdjacentHTML('beforeend', opcionesDe(c.aduanas, (a) => `${a.descrip} (${a.codigo})`));
  }).catch(() => {});
}

function leerFiltrosLista() {
  return {
    anio: $('#li-anio').value,
    aduana: $('#li-aduana').value,
    destinacion: $('#li-destinacion').value.trim().toUpperCase(),
    importador: $('#li-importador').value.trim(),
  };
}

// listaEstado.extra: NCM y país de origen que llegan desde el Tablero (no tienen campo propio)
const pedirLista = (pagina) => api('/despachos', {
  periodo: periodo(), ...listaEstado.filtros, ncm: listaEstado.extra?.ncm, origen: listaEstado.extra?.origen, grupos: listaEstado.extra?.grupos,
  orden: listaEstado.orden, dir: listaEstado.dir, pagina, tamanio: PARTE_LISTA,
});

function mostrarExtraLista() {
  const x = listaEstado.extra;
  $('#li-extra').innerHTML = x
    ? `<div class="alert alert-primary py-2 px-3 small d-flex align-items-center gap-2 mb-2">
        <i class="bi bi-funnel-fill"></i><span>Desde el Tablero: ${esc(x.etiqueta)}</span>
        <button type="button" class="btn-close ms-auto" id="b-quitar-extra" aria-label="Quitar este filtro" title="Quitar este filtro"></button></div>`
    : '';
}
$('#li-extra').addEventListener('click', (e) => {
  if (e.target.id !== 'b-quitar-extra') return;
  listaEstado.extra = null;
  cargarLista();
});
const PARTE_LISTA = 100;

async function cargarLista() {
  prepararFiltrosLista();
  listaEstado.cargada = true;
  mostrarExtraLista();
  const destino = $('#r-lista');
  const pedido = ++listaEstado.pedido;
  listaEstado.filtros = leerFiltrosLista();
  listaEstado.filas = [];
  if (listaEstado.observador) listaEstado.observador.disconnect();
  destino.innerHTML = '<p class="nota">Buscando despachos…</p>';
  try {
    const r = await pedirLista(1);
    if (pedido !== listaEstado.pedido) return;
    listaEstado.total = r.total;
    listaEstado.pagina = 1;
    listaEstado.filas = r.resultados;
    if (!r.total) {
      const hayFiltros = Object.values(listaEstado.filtros).some(Boolean) || listaEstado.extra;
      return mensaje(destino, hayFiltros ? 'No hay despachos con esos filtros en el período elegido.' : 'No hay despachos en este período. Cargá un mes con npm run mes en la carpeta carga.');
    }
    const columnas = encabezadosOrdenables(LISTA_COLUMNAS, listaEstado.orden, listaEstado.dir);
    destino.innerHTML = `<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
        <p class="small text-secondary mb-0"><span id="li-contador"></span> · Clic en un despacho para ver el detalle</p>
        <button type="button" id="b-lista-excel" class="btn btn-sm btn-outline-secondary">Exportar (CSV)</button></div>`
      + tabla(columnas, r.resultados.map(filaLista)).replace('<div class="tabla">', '<div class="tabla grilla-scroll" id="li-grilla">');
    contadorLista();
    vigilarFinalLista();
  } catch (err) {
    if (pedido === listaEstado.pedido) mensaje(destino, err.message, true);
  }
}

function contadorLista() {
  const c = $('#li-contador');
  if (c) c.textContent = `${num(listaEstado.total)} despachos${listaEstado.filas.length < listaEstado.total ? ` · mostrando ${num(listaEstado.filas.length)}` : ''}`;
}

function vigilarFinalLista() {
  const grilla = $('#li-grilla');
  const tbody = grilla && grilla.querySelector('tbody');
  if (!tbody || listaEstado.filas.length >= listaEstado.total) return;
  const centinela = document.createElement('tr');
  centinela.innerHTML = `<td colspan="${LISTA_COLUMNAS.length}" class="text-center text-secondary small">Cargando…</td>`;
  tbody.append(centinela);
  listaEstado.observador = new IntersectionObserver(async (entradas) => {
    if (!entradas[0].isIntersecting || listaEstado.cargando) return;
    await traerMasLista(centinela);
  }, { root: grilla, rootMargin: '0px 0px 300px 0px' });
  listaEstado.observador.observe(centinela);
}

// Trae la página siguiente; devuelve false si no había más
async function traerMasLista(centinela = null) {
  if (listaEstado.filas.length >= listaEstado.total || listaEstado.cargando) return false;
  listaEstado.cargando = true;
  const pedido = listaEstado.pedido;
  const marca = centinela || $('#li-grilla tbody tr:last-child');
  try {
    const r = await pedirLista(listaEstado.pagina + 1);
    if (pedido !== listaEstado.pedido) return false;
    listaEstado.pagina += 1;
    listaEstado.filas.push(...r.resultados);
    marca.insertAdjacentHTML('beforebegin', r.resultados.map(filaLista).join(''));
    contadorLista();
    if (listaEstado.filas.length >= listaEstado.total || !r.resultados.length) {
      listaEstado.observador?.disconnect();
      marca.remove();
    }
    return r.resultados.length > 0;
  } catch (err) {
    marca.cells[0].textContent = `No se pudieron traer más despachos: ${err.message}`;
    listaEstado.observador?.disconnect();
    return false;
  } finally {
    listaEstado.cargando = false;
  }
}

// Anterior / Siguiente en el panel: recorren la lista tal como está filtrada y ordenada
function actualizarNavegacion(nro) {
  const i = listaEstado.filas.findIndex((d) => d.nro_despacho === nro);
  document.querySelectorAll('#r-lista tr.actual').forEach((t) => t.classList.remove('actual'));
  $('#oc-nav').hidden = i < 0;
  if (i < 0) return;
  const fila = document.querySelector(`#r-lista tr[data-nro="${CSS.escape(nro)}"]`);
  if (fila) { fila.classList.add('actual'); fila.scrollIntoView({ block: 'nearest' }); }
  $('#oc-anterior').disabled = i === 0;
  $('#oc-siguiente').disabled = i === listaEstado.total - 1;
}

async function moverDespacho(paso) {
  const actual = document.querySelector('#r-lista tr.actual');
  let i = actual ? listaEstado.filas.findIndex((d) => d.nro_despacho === actual.dataset.nro) : -1;
  if (i < 0) return;
  i += paso;
  if (i < 0) return;
  if (i >= listaEstado.filas.length && !(await traerMasLista())) return;
  const d = listaEstado.filas[i];
  if (!d) return;
  $('#nro').value = d.nro_despacho;
  mostrarDespacho(d.nro_despacho);
}
$('#oc-anterior').addEventListener('click', () => moverDespacho(-1));
$('#oc-siguiente').addEventListener('click', () => moverDespacho(1));
document.addEventListener('keydown', (e) => {
  if (!document.body.classList.contains('con-despacho') || $('#oc-nav').hidden) return;
  if (e.target.closest('input, select, textarea')) return;
  if (e.key === 'ArrowLeft') moverDespacho(-1);
  if (e.key === 'ArrowRight') moverDespacho(1);
});

// CSV con lo filtrado (hasta 5.000 despachos)
async function exportarLista() {
  const boton = $('#b-lista-excel');
  boton.disabled = true;
  boton.textContent = 'Preparando…';
  try {
    const todas = [];
    for (let pagina = 1; todas.length < Math.min(listaEstado.total, 5000); pagina++) {
      const r = await pedirLista(pagina);
      if (!r.resultados.length) break;
      todas.push(...r.resultados);
    }
    const f = listaEstado.filtros;
    const criterio = [f.anio && `Año 20${f.anio}`, f.aduana && `Aduana ${f.aduana}`, f.destinacion && `Destinación ${f.destinacion}`, f.importador && `Importador con "${f.importador}"`, listaEstado.extra && listaEstado.extra.etiqueta].filter(Boolean).join(' · ') || 'Sin filtros';
    const lineas = [['SISTEMA COMEX - DESPACHOS'], ['Periodo', periodo() ? mes(periodo()) : 'Todos'], ['Filtros', criterio],
      ...(listaEstado.total > todas.length ? [['Aviso', `Se exportan los primeros ${todas.length} de ${listaEstado.total}`]] : []), [],
      ['Despacho', 'Destinacion', 'Aduana', 'Periodo', 'Importador', 'Items', 'Divisa', 'FOB total factura'],
      ...todas.slice(0, 5000).map((d) => [d.nro_despacho, d.destinacion, `${d.aduana} ${d.aduana_desc || ''}`.trim(), mes(d.periodo),
        d.importador, d.items, d.divisa_abrev || d.divisa, importe(d.fob_total_divisa)])];
    const csv = '﻿' + lineas.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    enlace.download = `Despachos_${periodo() || 'todos'}${f.anio ? `_${f.anio}` : ''}${f.aduana ? `_${f.aduana}` : ''}.csv`;
    enlace.click();
    setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
  } catch (err) {
    alert(`No se pudo exportar: ${err.message}`);   // eslint-disable-line no-alert
  } finally {
    boton.disabled = false;
    boton.textContent = 'Exportar (CSV)';
  }
}

$('#r-lista').addEventListener('click', (e) => {
  const orden = e.target.closest('button.orden');
  if (orden) {
    const col = orden.dataset.orden;
    if (listaEstado.orden === col) listaEstado.dir = listaEstado.dir === 'asc' ? 'desc' : 'asc';
    else { listaEstado.orden = col; listaEstado.dir = col === 'importador' ? 'asc' : 'desc'; }
    return cargarLista();
  }
  if (e.target.closest('#b-lista-excel')) return exportarLista();
  const fila = e.target.closest('tr[data-nro]');
  if (!fila) return;
  $('#nro').value = fila.dataset.nro;
  mostrarDespacho(fila.dataset.nro);
});

$('#f-lista').addEventListener('submit', (e) => {
  e.preventDefault();
  const imp = $('#li-importador').value.trim();
  if (imp && imp.length < 3) return mensaje($('#r-lista'), 'Escribí al menos 3 letras del importador, o dejalo vacío.', true);
  cargarLista();
});
$('#b-limpiar-lista').addEventListener('click', () => {
  $('#f-lista').reset();
  listaEstado.extra = null;
  listaEstado.orden = 'despacho';
  listaEstado.dir = 'desc';
  cargarLista();
});

// ---------- subpartidas ----------
$('#f-subpartidas').addEventListener('submit', async (e) => {
  e.preventDefault();
  const destino = $('#r-subpartidas');
  const desde = $('#desde').value.trim();
  if (!desde) return mensaje(destino, 'Escribí al menos el comienzo del rango, por ejemplo 8471 o 84.', true);
  try {
    const hasta = $('#hasta').value.trim();
    const f = filtrosDe('fs');
    const r = await api('/subpartidas', {
      desde, hasta, periodo: periodo(),
      origenes: f.origenes, region: f.region, paises: f.paises, aduanas: f.aduanas, periodo_desde: f.desde, periodo_hasta: f.hasta,
    });
    const criterio = textoFiltrosDe('fs');
    if (r.subpartidas.length === 0) return mensaje(destino, `No hay importaciones en ese rango con esos filtros (${criterio}).`);

    const filas = r.subpartidas.map((s) => `
      <tr>
        <td><a href="#" class="ncm-link codigo" data-ncm="${esc(s.ncm)}">${esc(s.ncm)}</a></td>
        <td class="desc" title="${esc(s.descripcion)}">${esc(corto(s.descripcion, 80))}</td>
        <td class="n">${num(s.despachos)}</td>
        <td class="n">${num(s.items)}</td>
        <td class="n">${num(s.cantidad)} ${esc(s.unidad_desc || s.unidad)}</td>
        <td class="n">${usd(s.fob_usd)}</td>
        <td class="n">${usd(s.vu_promedio)}</td>
        <td class="n">${num(s.paises_origen)}</td>
      </tr>`);

    filas.push(`<tr class="total"><td colspan="3">Total</td><td class="n">${num(r.totales.items)}</td><td></td>
      <td class="n">${usd(r.totales.fob_usd)}</td><td colspan="2"></td></tr>`);

    // Barra con ambos botones: Excel y PDF/Imprimir
    const barraAcciones = `
      <div class="despacho-acciones" style="margin-bottom: 12px; display: flex; justify-content: flex-end; gap: 0.5rem;">
        <button type="button" id="b-subpartidas-excel" class="btn-secundario">Exportar (CSV)</button>
        <button type="button" id="b-subpartidas-pdf" class="btn-secundario">Imprimir</button>
      </div>`;

    destino.innerHTML = barraAcciones + `
      <div class="reporte-print-header">
        <h2 style="margin: 0 0 0.25rem 0;">Consulta de Subpartidas NCM</h2>
        <p style="margin: 0 0 1rem 0; color: #555; font-size: 0.9rem;">
          <strong>Rango:</strong> ${esc(desde)}${hasta ? ' hasta ' + esc(hasta) : ''} · ${esc(criterio)}
        </p>
      </div>` + tabla([
      { titulo: 'NCM' }, { titulo: 'Mercadería' }, { titulo: 'Despachos', n: true }, { titulo: 'Ítems', n: true },
      { titulo: 'Cantidad', n: true }, { titulo: 'FOB', n: true }, { titulo: 'Valor unitario', n: true },
      { titulo: 'Orígenes', n: true },
    ], filas) + (r.recortado ? '<p class="mensaje">Se muestran las primeras subpartidas; acotá el rango para ver el resto.</p>' : '');

    
    // Evento Imprimir / PDF
    const btnSubPdf = document.getElementById('b-subpartidas-pdf');
    if (btnSubPdf) {
      btnSubPdf.onclick = () => {
        const titOriginal = document.title;
        document.title = `Subpartidas_${desde}${hasta ? '_' + hasta : ''}`;
        window.print();
        document.title = titOriginal;
      };
    }

    // Evento Exportar a Excel (CSV)
    const btnSubXls = document.getElementById('b-subpartidas-excel');
    if (btnSubXls) {
      btnSubXls.onclick = () => {
        const limpiar = (val) => {
          if (val === null || val === undefined) return '';
          return String(val).split('"').join('""').split('\n').join(' ').split('\r').join('').trim();
        };

        const lineas = [
          ['SISTEMA COMEX - CONSULTA DE SUBPARTIDAS'],
          ['Rango', `${desde}${hasta ? ' a ' + hasta : ''}`],
          ['Filtros', criterio],
          [],
          ['NCM', 'Mercaderia', 'Despachos', 'Items', 'Cantidad', 'Unidad', 'FOB USD', 'Valor Unitario USD', 'Paises Origen']
        ];

        r.subpartidas.forEach((s) => {
          lineas.push([
            s.ncm,
            s.descripcion || '',
            s.despachos,
            s.items,
            importe(s.cantidad),
            s.unidad_desc || s.unidad,
            importe(s.fob_usd),
            importe(s.vu_promedio),
            s.paises_origen
          ]);
        });

        lineas.push([]);
        lineas.push(['TOTAL', '', '', r.totales.items, '', '', importe(r.totales.fob_usd), '', '']);

        const csvContent = '\uFEFF' + lineas
          .map((fila) => fila.map((col) => '"' + limpiar(col) + '"').join(';'))
          .join('\r\n');

        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const enlace = document.createElement('a');
        enlace.href = URL.createObjectURL(blob);
        enlace.setAttribute('download', `Subpartidas_${desde}${hasta ? '_' + hasta : ''}.csv`);
        document.body.appendChild(enlace);
        enlace.click();
        document.body.removeChild(enlace);
        setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
      };
    }
  } catch (err) {
    mensaje(destino, err.message, true);
  }
});

$('#b-limpiar-subpartidas').addEventListener('click', () => {
  $('#desde').value = '';
  $('#hasta').value = '';
  ['origen', 'region', 'aduana', 'desde', 'hasta'].forEach((c) => { $(`#fs-${c}`).value = ''; });
  $('#fs-region').dispatchEvent(new Event('change'));
  $('#r-subpartidas').innerHTML = '';
  $('#desde').focus();
});

// Clic en una subpartida: abre sus precios por origen
$('#r-subpartidas').addEventListener('click', (e) => {
  const link = e.target.closest('[data-ncm]');
  if (!link) return;
  e.preventDefault();
  $('#ncm').value = link.dataset.ncm;
  document.querySelector('[data-panel="p-ncm"]').click();
  copiarFiltros('fs', 'fn').then(() => $('#f-ncm').requestSubmit());
});



// ---------- precios por NCM ----------
// Filtros: región y país de procedencia, aduana y rango de períodos. Las
// listas se piden una vez, al abrir la pestaña.
// Regiones, países y aduanas: se piden una sola vez y los usan varias pestañas
let pedidoCatalogos = null;
function obtenerCatalogos() {
  if (!pedidoCatalogos) pedidoCatalogos = api('/catalogos').catch((err) => { pedidoCatalogos = null; throw err; });
  return pedidoCatalogos;
}
// Unidad de medida con su código y su abreviatura del KIT: "01 - KG", "04 - M3".
// Algunas abreviaturas del KIT no dicen nada solas ("1" para unidad, "2 U" para
// par): en esos casos va la descripción ("07 - Unidad", "08 - Par").
function unidadTexto(o) {
  if (!o.unidad) return '';
  const abrev = String(o.unidad_abrev || '').trim();
  const desc = String(o.unidad_desc || '').trim().toLowerCase();
  const texto = /^[A-Za-z]+\d?$/.test(abrev) ? abrev : desc && desc[0].toUpperCase() + desc.slice(1);
  return texto ? `${o.unidad} - ${texto}` : o.unidad;
}

const opcionesDe = (lista, texto) => lista.map((x) => `<option value="${esc(x.codigo)}">${esc(texto(x))}</option>`).join('');

// Filtros de origen, procedencia, aduana y rango de períodos. Los usan Precios
// por NCM (prefijo "fn") y Subpartidas (prefijo "fs"), con los mismos campos.
const filtrosCargados = {};
function prepararFiltros(pref) {
  if (filtrosCargados[pref]) return filtrosCargados[pref];
  filtrosCargados[pref] = obtenerCatalogos().then((c) => {
    const opciones = opcionesDe;
    $(`#${pref}-region`).insertAdjacentHTML('beforeend', opciones(c.regiones, (r) => r.nombre));
    $(`#${pref}-aduana`).insertAdjacentHTML('beforeend', opciones(c.aduanas, (a) => `${a.descrip} (${a.codigo})`));
    const paises = c.paises;
    $(`#${pref}-origen`).insertAdjacentHTML('beforeend', opciones(paises, (p) => `${p.descrip} (${p.codigo})`));
    const llenarPaises = () => {
      const region = $(`#${pref}-region`).value;
      const elegido = $(`#${pref}-pais`).value;
      $(`#${pref}-pais`).innerHTML = '<option value="">Todos</option>'
        + opciones(paises.filter((p) => !region || p.codigo.startsWith(region)), (p) => `${p.descrip} (${p.codigo})`);
      if ([...$(`#${pref}-pais`).options].some((o) => o.value === elegido)) $(`#${pref}-pais`).value = elegido;
    };
    llenarPaises();
    $(`#${pref}-region`).addEventListener('change', llenarPaises);
    // Los períodos son los mismos del selector de arriba
    const meses = [...$('#periodo').options].filter((o) => o.value).map((o) => `<option value="${o.value}">${mes(o.value)}</option>`).join('');
    $(`#${pref}-desde`).insertAdjacentHTML('beforeend', meses);
    $(`#${pref}-hasta`).insertAdjacentHTML('beforeend', meses);
  }).catch(() => { filtrosCargados[pref] = null; });
  return filtrosCargados[pref];
}
const cargarFiltrosNcm = () => prepararFiltros('fn');
document.querySelector('[data-panel="p-ncm"]').addEventListener('click', cargarFiltrosNcm);
document.querySelector('[data-panel="p-subpartidas"]').addEventListener('click', () => prepararFiltros('fs'));

function filtrosDe(pref) {
  return {
    origenes: $(`#${pref}-origen`).value,
    region: $(`#${pref}-region`).value,
    paises: $(`#${pref}-pais`).value,
    aduanas: $(`#${pref}-aduana`).value,
    desde: $(`#${pref}-desde`).value,
    hasta: $(`#${pref}-hasta`).value,
  };
}
const filtrosNcm = () => filtrosDe('fn');

// Texto con los filtros aplicados, para la pantalla y el CSV
function textoFiltrosDe(pref) {
  const f = filtrosDe(pref);
  const sel = (id) => $(id).selectedOptions[0]?.textContent || '';
  const partes = [];
  if (f.desde || f.hasta) partes.push(`Períodos ${f.desde ? mes(f.desde) : 'inicio'} a ${f.hasta ? mes(f.hasta) : 'último'}`);
  else partes.push(`Período ${periodo() ? mes(periodo()) : 'todos'}`);
  if (f.origenes) partes.push(`Origen ${sel(`#${pref}-origen`)}`);
  if (f.paises) partes.push(`Procedencia ${sel(`#${pref}-pais`)}`);
  else if (f.region) partes.push(`Procedencia ${sel(`#${pref}-region`)}`);
  if (f.aduanas) partes.push(`Aduana ${sel(`#${pref}-aduana`)}`);
  return partes.join(' · ');
}
const textoFiltrosNcm = () => textoFiltrosDe('fn');

// Pasa los filtros de Subpartidas a Precios (al abrir los precios de una NCM)
async function copiarFiltros(de, a) {
  await Promise.all([prepararFiltros(de), prepararFiltros(a)]);
  for (const campo of ['origen', 'region', 'aduana', 'desde', 'hasta']) $(`#${a}-${campo}`).value = $(`#${de}-${campo}`).value;
  $(`#${a}-region`).dispatchEvent(new Event('change'));   // rearma la lista de países de procedencia
  $(`#${a}-pais`).value = $(`#${de}-pais`).value;
}
$('#f-ncm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const destino = $('#r-ncm');
  const ncm = $('#ncm').value.trim();
  if (!ncm) return mensaje(destino, 'Escribí una partida (8471), una subpartida (8471.30) o una NCM (8471.30.12), con o sin puntos.', true);
  if (!/^(\d{4}|\d{6}|\d{8})$/.test(ncm.replace(/\./g, ''))) {
    return mensaje(destino, 'La consulta va por partida completa (4 dígitos), subpartida (6) o NCM (8). Por ejemplo 8471, 8471.30 u 8471.30.12.', true);
  }
  try {
    const [precios, bajos] = await Promise.all([
      api(`/ncm/${encodeURIComponent(ncm)}/precios`, { periodo: periodo(), ...filtrosNcm() }),
      api(`/ncm/${encodeURIComponent(ncm)}/valores-bajos`, { periodo: periodo(), ...filtrosNcm(), umbral: $('#umbral').value }),
    ]);

    // En partida o subpartida se suman varias NCM: se muestra cuántas y la NCM de cada alerta
    const agrupa = precios.nivel !== 'ncm';
    const NOMBRE_NIVEL = { partida: 'Partida', subpartida: 'Subpartida', ncm: 'NCM' };

    const filasOrigen = precios.origenes.map((o) => `
      <tr>
        <td>${codigo(o.pais_origen, o.pais_origen_desc)}</td>
        <td title="${esc(o.unidad_desc || '')}">${esc(unidadTexto(o))}</td>
        ${agrupa ? `<td class="n">${num(o.posiciones)}</td>` : ''}
        <td class="n">${o.items}</td>
        <td class="n">${num(o.cantidad)}</td>
        <td class="n">${usd(o.vu_min)}</td>
        <td class="n">${usd(o.vu_promedio)}</td>
        <td class="n">${usd(o.vu_max)}</td>
        <td class="n">${usd(o.fob_usd)}</td>
      </tr>`);

    const filasBajos = bajos.items.map((b) => `
      <tr class="bajo">
        <td class="codigo">${esc(b.nro_despacho)}</td>
        ${agrupa ? `<td class="codigo">${esc(b.ncm)}</td>` : ''}
        <td>${esc(b.importador)}</td>
        <td class="codigo">${esc(b.pais_origen)}</td>
        <td class="codigo">${esc(b.pais_procedencia)}</td>
        <td class="codigo">${esc(b.aduana)}</td>
        <td class="n">${num(b.cantidad)}</td>
        <td class="n">${usd(b.valor_unitario)}</td>
        <td class="n">${usd(b.vu_promedio)}</td>
        <td class="n proporcion">${num(b.proporcion * 100)} %</td>
      </tr>`);

    const barraAcciones = `
      <div class="despacho-acciones" style="margin-bottom: 12px; display: flex; justify-content: flex-end; gap: 0.5rem;">
        <button type="button" id="b-ncm-excel" class="btn-secundario">Exportar Excel (CSV)</button>
        <button type="button" id="b-ncm-pdf" class="btn-secundario">Imprimir / PDF</button>
      </div>`;

    destino.innerHTML = barraAcciones + `
      <h2>${NOMBRE_NIVEL[precios.nivel] || 'NCM'} ${esc(precios.ncm)}</h2>
      <p class="nota">${esc(corto(precios.descripcion, 300) || 'Sin descripción en el KIT.')}</p>
      <p class="nota"><strong>Filtros:</strong> ${esc(textoFiltrosNcm())}</p>
      ${agrupa ? '<p class="nota">El promedio por origen junta todas las NCM de la ' + (precios.nivel === 'partida' ? 'partida' : 'subpartida')
        + ' con la misma unidad: si son mercaderías distintas, sirve como orientación. Las alertas de abajo comparan cada ítem con el promedio de su propia NCM.</p>' : ''}
      ${precios.origenes.length === 0 ? '<p class="mensaje">No hay importaciones con esos filtros.</p>' : tabla([
        { titulo: 'Origen' }, { titulo: 'Unidad' }, ...(agrupa ? [{ titulo: 'NCM distintas', n: true }] : []),
        { titulo: 'Ítems', n: true }, { titulo: 'Cantidad', n: true },
        { titulo: 'Mínimo', n: true }, { titulo: 'Promedio', n: true }, { titulo: 'Máximo', n: true },
        { titulo: 'FOB', n: true },
      ], filasOrigen)}
      <h2>Valores unitarios por debajo del ${num(bajos.umbral * 100)} % del promedio</h2>
      ${filasBajos.length ? tabla([
        { titulo: 'Despacho' }, ...(agrupa ? [{ titulo: 'NCM' }] : []), { titulo: 'Importador' }, { titulo: 'Origen' },
        { titulo: 'Proced.' }, { titulo: 'Aduana' },
        { titulo: 'Cantidad', n: true }, { titulo: 'Declarado', n: true }, { titulo: 'Promedio NCM', n: true },
        { titulo: 'Proporción', n: true },
      ], filasBajos) : '<p class="mensaje">Ningún ítem queda por debajo de ese umbral.</p>'}`;

    // Evento Imprimir / PDF
    const btnNcmPdf = document.getElementById('b-ncm-pdf');
    if (btnNcmPdf) {
      btnNcmPdf.onclick = () => {
        const titOriginal = document.title;
        document.title = `Precios_NCM_${ncm}`;
        window.print();
        document.title = titOriginal;
      };
    }

    // Evento Exportar Excel (CSV)
    const btnNcmXls = document.getElementById('b-ncm-excel');
    if (btnNcmXls) {
      btnNcmXls.onclick = () => {
        const limpiar = (val) => {
          if (val === null || val === undefined) return '';
          return String(val).split('"').join('""').split('\n').join(' ').split('\r').join('').trim();
        };

        const lineas = [
          ['SISTEMA COMEX - PRECIOS POR POSICION NCM'],
          [NOMBRE_NIVEL[precios.nivel] || 'NCM', precios.ncm],
          ['Descripcion', precios.descripcion || ''],
          ['Filtros', textoFiltrosNcm()],
          [],
          ['RESUMEN POR ORIGEN'],
          ['Origen', 'Codigo Pais', 'Unidad', ...(agrupa ? ['NCM distintas'] : []), 'Items', 'Cantidad', 'VU Minimo USD', 'VU Promedio USD', 'VU Maximo USD', 'FOB USD']
        ];

        precios.origenes.forEach((o) => {
          lineas.push([
            o.pais_origen_desc || o.pais_origen,
            o.pais_origen,
            unidadTexto(o),
            ...(agrupa ? [o.posiciones] : []),
            o.items,
            importe(o.cantidad),
            importe(o.vu_min),
            importe(o.vu_promedio),
            importe(o.vu_max),
            importe(o.fob_usd)
          ]);
        });

        if (bajos.items && bajos.items.length) {
          lineas.push([]);
          lineas.push([`VALORES POR DEBAJO DEL ${num(bajos.umbral * 100)}% DEL PROMEDIO`]);
          lineas.push(['Despacho', ...(agrupa ? ['NCM'] : []), 'Importador', 'Origen', 'Procedencia', 'Aduana', 'Cantidad', 'Declarado USD', 'Promedio NCM USD', 'Proporcion']);
          bajos.items.forEach((b) => {
            lineas.push([
              b.nro_despacho,
              ...(agrupa ? [b.ncm] : []),
              b.importador,
              b.pais_origen,
              b.pais_procedencia,
              b.aduana,
              importe(b.cantidad),
              importe(b.valor_unitario),
              importe(b.vu_promedio),
              `${num(b.proporcion * 100)} %`
            ]);
          });
        }

        const csvContent = '\uFEFF' + lineas
          .map((fila) => fila.map((col) => '"' + limpiar(col) + '"').join(';'))
          .join('\r\n');

        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const enlace = document.createElement('a');
        enlace.href = URL.createObjectURL(blob);
        enlace.setAttribute('download', `Precios_NCM_${ncm}.csv`);
        document.body.appendChild(enlace);
        enlace.click();
        document.body.removeChild(enlace);
        setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
      };
    }
  } catch (err) {
    mensaje(destino, err.message, true);
  }
});

$('#b-limpiar-ncm').addEventListener('click', () => {
  $('#ncm').value = '';
  ['#fn-origen', '#fn-region', '#fn-aduana', '#fn-desde', '#fn-hasta'].forEach((s) => { $(s).value = ''; });
  $('#fn-region').dispatchEvent(new Event('change'));
  $('#fn-pais').value = '';
  $('#r-ncm').innerHTML = '';
  $('#ncm').focus();
});



// ---------- importadores ----------
// Grilla de todos los importadores del período, ordenable por columna, con
// barra de desplazamiento: trae de a 100 filas y pide las siguientes al llegar
// al final. Al elegir un importador (de la lista de sugerencias o con un clic
// en la grilla) se ven sus despachos, con la misma grilla. "Buscar" con un
// texto filtra la grilla por nombre.
const IMP_COLUMNAS = [
  { orden: 'nombre', titulo: 'Importador' }, { orden: 'despachos', titulo: 'Despachos', n: true },
  { orden: 'items', titulo: 'Ítems', n: true }, { orden: 'fob', titulo: 'FOB US$', n: true },
  { titulo: 'Participación', n: true },
];
const IMPD_COLUMNAS = [
  { orden: 'despacho', titulo: 'Despacho' }, { orden: 'fecha', titulo: 'Período' }, { titulo: 'Destinación' },
  { titulo: 'Aduana' }, { titulo: 'Procedencia' }, { orden: 'items', titulo: 'Ítems', n: true }, { orden: 'fob', titulo: 'FOB US$', n: true },
];
const PARTE = 100;
const impEstado = {
  vista: 'lista', q: '', orden: 'fob', dir: 'desc',             // grilla de importadores
  importador: null, ordenD: 'fecha', dirD: 'desc',              // despachos de uno
  filas: [], total: 0, totalFob: 0, cargando: false, periodo: null, cargada: false, pedido: 0,
};
let observadorImp = null;
const pct2 = (v) => `${fmtNum.format(Math.round(v * 10000) / 100)} %`;

function encabezadosOrdenables(columnas, orden, dir) {
  return columnas.map((c) => {
    if (!c.orden) return { n: c.n, titulo: c.titulo };
    const activa = c.orden === orden;
    const flecha = activa ? (dir === 'asc' ? ' ▲' : ' ▼') : '';
    const sentido = activa ? (dir === 'asc' ? 'ascending' : 'descending') : 'none';
    return { n: c.n, titulo: `<button type="button" class="orden${activa ? ' activa' : ''}" data-orden="${c.orden}" aria-sort="${sentido}" title="Ordenar por ${c.titulo}">${c.titulo}${flecha}</button>` };
  });
}

function filaImportador(r) {
  return `<tr class="fila-clic" data-id="${r.id}" title="Ver los despachos de ${esc(r.nombre)}">
    <td>${esc(r.nombre)}</td><td class="n">${num(r.despachos)}</td><td class="n">${num(r.items)}</td>
    <td class="n">${usd(r.fob_usd)}</td><td class="n">${pct2(r.participacion)}</td></tr>`;
}

function filaDespachoImp(d) {
  return `<tr class="fila-clic" data-nro="${esc(d.nro_despacho)}" title="Ver el despacho">
    <td class="codigo">${esc(d.nro_despacho)}</td><td>${esc(mes(d.periodo))}</td><td class="codigo">${esc(d.destinacion)}</td>
    <td>${codigo(d.aduana, d.aduana_desc)}</td><td>${codigo(d.pais_procedencia, d.pais_procedencia_desc)}</td>
    <td class="n">${num(d.items)}</td><td class="n">${usd(d.fob_usd)}</td></tr>`;
}

// Pide una parte (desde = filas ya cargadas) de la grilla que se esté viendo
function pedirParte(desde, limite = PARTE) {
  if (impEstado.vista === 'lista') {
    return api('/importadores/ranking', { periodo: periodo(), q: impEstado.q, orden: impEstado.orden, dir: impEstado.dir, desde, limite });
  }
  return api(`/importadores/${impEstado.importador.id}/despachos`, { periodo: periodo(), orden: impEstado.ordenD, dir: impEstado.dirD, desde, limite });
}

async function cargarImportadores() {
  const destino = $('#r-importadores');
  const pedido = ++impEstado.pedido;     // si llega una respuesta vieja (otro orden, otro período), se descarta
  impEstado.cargada = true;
  impEstado.periodo = periodo();
  impEstado.filas = [];
  if (observadorImp) observadorImp.disconnect();
  destino.innerHTML = `<p class="nota">${impEstado.vista === 'lista' ? 'Armando el ranking de importadores del período (la primera vez tarda unos segundos)…' : 'Buscando los despachos…'}</p>`;
  try {
    const r = await pedirParte(0);
    if (pedido !== impEstado.pedido) return;
    if (impEstado.vista === 'importador') impEstado.importador = r.importador;
    impEstado.total = r.total;
    impEstado.totalFob = r.total_fob;
    impEstado.filas = r.filas;
    dibujarGrillaImportadores();
  } catch (err) {
    if (pedido === impEstado.pedido) mensaje(destino, err.message, true);
  }
}

function dibujarGrillaImportadores() {
  const destino = $('#r-importadores');
  const lista = impEstado.vista === 'lista';
  const per = periodo() ? mes(periodo()) : 'todos los períodos';
  if (!impEstado.filas.length) {
    return mensaje(destino, lista
      ? (impEstado.q ? `Ningún importador con "${impEstado.q}" en ${per}.` : `No hay importaciones en ${per}.`)
      : `${impEstado.importador.nombre} no tiene despachos en ${per}.`);
  }
  let cabecera;
  if (lista) {
    cabecera = `<div class="d-flex flex-wrap justify-content-between align-items-end gap-2 mb-2">
      <div><h3 class="h6 fw-bold mb-1">Importadores · ${esc(per)}${impEstado.q ? ` · nombre con "${esc(impEstado.q)}"` : ''}</h3>
        <p class="small text-secondary mb-0"><span id="imp-contador"></span> · FOB total del período ${usd(impEstado.totalFob)} · Clic en un importador para ver sus despachos</p></div>
      <button type="button" id="b-importadores-excel" class="btn btn-sm btn-outline-secondary">Exportar (CSV)</button></div>`;
  } else {
    const i = impEstado.importador;
    cabecera = `<nav class="small mb-2"><a href="#" id="imp-volver"><i class="bi bi-arrow-left"></i> Todos los importadores</a></nav>
      <div class="d-flex flex-wrap justify-content-between align-items-end gap-2 mb-2">
      <div><h3 class="h5 fw-bold mb-1">${esc(i.nombre)}</h3>
        <p class="small text-secondary mb-0">${esc(per[0].toUpperCase() + per.slice(1))} · <span id="imp-contador"></span> · ${num(i.items)} ítems · FOB ${usd(i.fob_usd)} · Clic en un despacho para ver el detalle</p></div>
      <button type="button" id="b-importadores-excel" class="btn btn-sm btn-outline-secondary">Exportar (CSV)</button></div>`;
  }
  const columnas = lista
    ? encabezadosOrdenables(IMP_COLUMNAS, impEstado.orden, impEstado.dir)
    : encabezadosOrdenables(IMPD_COLUMNAS, impEstado.ordenD, impEstado.dirD);
  const filas = impEstado.filas.map(lista ? filaImportador : filaDespachoImp);
  destino.innerHTML = cabecera + tabla(columnas, filas).replace('<div class="tabla">', '<div class="tabla grilla-scroll" id="imp-grilla">')
    + '<div id="imp-fin" class="small text-secondary text-center py-1"></div>';
  actualizarContador();
  vigilarFinal();
}

function actualizarContador() {
  const c = $('#imp-contador');
  const nombre = impEstado.vista === 'lista' ? 'importadores' : 'despachos';
  if (c) c.textContent = `${num(impEstado.total)} ${nombre}${impEstado.filas.length < impEstado.total ? ` · mostrando ${num(impEstado.filas.length)}` : ''}`;
  const fin = $('#imp-fin');
  if (fin) fin.textContent = impEstado.filas.length < impEstado.total ? 'Bajá en la grilla para ver más…' : '';
}

// Al acercarse al final de la grilla, trae la parte siguiente
function vigilarFinal() {
  const grilla = $('#imp-grilla');
  const tbody = grilla && grilla.querySelector('tbody');
  if (!tbody || impEstado.filas.length >= impEstado.total) return;
  const centinela = document.createElement('tr');
  centinela.id = 'imp-centinela';
  centinela.innerHTML = `<td colspan="${tbody.rows[0].cells.length}" class="text-center text-secondary small">Cargando…</td>`;
  tbody.append(centinela);
  observadorImp = new IntersectionObserver(async (entradas) => {
    if (!entradas[0].isIntersecting || impEstado.cargando) return;
    impEstado.cargando = true;
    const pedido = impEstado.pedido;
    try {
      const r = await pedirParte(impEstado.filas.length);
      if (pedido !== impEstado.pedido) return;
      impEstado.filas.push(...r.filas);
      centinela.insertAdjacentHTML('beforebegin', r.filas.map(impEstado.vista === 'lista' ? filaImportador : filaDespachoImp).join(''));
      actualizarContador();
      if (impEstado.filas.length >= impEstado.total || !r.filas.length) { observadorImp.disconnect(); centinela.remove(); }
    } catch (err) {
      centinela.cells[0].textContent = `No se pudieron traer más filas: ${err.message}`;
      observadorImp.disconnect();
    } finally {
      impEstado.cargando = false;
    }
  }, { root: grilla, rootMargin: '0px 0px 300px 0px' });
  observadorImp.observe(centinela);
}

function abrirImportador(id, nombre) {
  impEstado.vista = 'importador';
  impEstado.importador = { id, nombre };
  impEstado.ordenD = 'fecha';
  impEstado.dirD = 'desc';
  cargarImportadores();
}

function volverALista() {
  impEstado.vista = 'lista';
  impEstado.importador = null;
  cargarImportadores();
}

// CSV con la lista completa (no sólo lo cargado en pantalla), con el orden elegido
async function exportarImportadores() {
  const boton = $('#b-importadores-excel');
  boton.disabled = true;
  boton.textContent = 'Preparando…';
  try {
    const r = await pedirParte(0, 100000);
    const per = periodo() ? mes(periodo()) : 'Todos';
    const lista = impEstado.vista === 'lista';
    const lineas = lista
      ? [['SISTEMA COMEX - IMPORTADORES'], ['Periodo', per], ...(impEstado.q ? [['Nombre con', impEstado.q]] : []), [],
        ['Importador', 'Despachos', 'Items', 'FOB USD', 'Participacion %'],
        ...r.filas.map((x) => [x.nombre, x.despachos, x.items, importe(x.fob_usd), importe(x.participacion * 100)])]
      : [['SISTEMA COMEX - DESPACHOS DE UN IMPORTADOR'], ['Importador', r.importador.nombre], ['Periodo', per], [],
        ['Despacho', 'Periodo', 'Destinacion', 'Aduana', 'Procedencia', 'Items', 'FOB USD'],
        ...r.filas.map((x) => [x.nro_despacho, mes(x.periodo), x.destinacion, `${x.aduana} ${x.aduana_desc || ''}`.trim(),
          `${x.pais_procedencia || ''} ${x.pais_procedencia_desc || ''}`.trim(), x.items, importe(x.fob_usd)])];
    const csv = '﻿' + lineas.map((f) => f.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const sufijo = lista ? (impEstado.q || 'todos') : r.importador.nombre.replace(/[^\w]+/g, '_').slice(0, 40);
    enlace.download = `Importadores_${sufijo}_${periodo() || 'todos'}.csv`;
    enlace.click();
    setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
  } catch (err) {
    alert(`No se pudo exportar: ${err.message}`);   // eslint-disable-line no-alert
  } finally {
    boton.disabled = false;
    boton.textContent = 'Exportar (CSV)';
  }
}

$('#r-importadores').addEventListener('click', (e) => {
  const orden = e.target.closest('button.orden');
  if (orden) {
    const lista = impEstado.vista === 'lista';
    const clave = lista ? 'orden' : 'ordenD';
    const sentido = lista ? 'dir' : 'dirD';
    const col = orden.dataset.orden;
    if (impEstado[clave] === col) impEstado[sentido] = impEstado[sentido] === 'asc' ? 'desc' : 'asc';
    else { impEstado[clave] = col; impEstado[sentido] = col === 'nombre' || col === 'despacho' ? 'asc' : 'desc'; }
    return cargarImportadores();
  }
  if (e.target.closest('#b-importadores-excel')) return exportarImportadores();
  if (e.target.closest('#imp-volver')) { e.preventDefault(); return volverALista(); }
  const fila = e.target.closest('tr.fila-clic');
  if (!fila) return;
  if (fila.dataset.id) return abrirImportador(Number(fila.dataset.id), fila.cells[0].textContent);
  if (fila.dataset.nro) mostrarDespacho(fila.dataset.nro);   // se abre en el panel lateral
});

$('#f-importadores').addEventListener('submit', (e) => {
  e.preventDefault();
  const busqueda = $('#q').value.trim();
  if (busqueda && busqueda.length < 3) return mensaje($('#r-importadores'), 'Escribí al menos 3 letras del nombre del importador, o dejalo vacío para ver todos.', true);
  impEstado.vista = 'lista';
  impEstado.q = busqueda;
  cargarImportadores();
});

$('#b-limpiar-importadores').addEventListener('click', () => {
  $('#q').value = '';
  impEstado.q = '';
  impEstado.vista = 'lista';
  impEstado.orden = 'fob';
  impEstado.dir = 'desc';
  cargarImportadores();
  $('#q').focus();
});

// ---------- triangulaciones ----------
// Filtros (NCM, origen, procedencia) y orden por columna. El orden lo hace
// la API: se muestran las primeras filas según la columna elegida.
const triEstado = { orden: 'fob', dir: 'desc', limite: 50 };
const TRI_COLUMNAS = [
  { orden: 'ncm', titulo: 'NCM' }, { orden: 'origen', titulo: 'Origen' }, { orden: 'procedencia', titulo: 'Procedencia' },
  { orden: 'items', titulo: 'Ítems', n: true }, { orden: 'fob', titulo: 'FOB', n: true },
];

let paisesTriCargados = null;
function cargarFiltrosTri() {
  if (!paisesTriCargados) {
    paisesTriCargados = obtenerCatalogos().then((c) => {
      const lista = opcionesDe(c.paises, (p) => `${p.descrip} (${p.codigo})`);
      $('#tr-origen').insertAdjacentHTML('beforeend', lista);
      $('#tr-proc').insertAdjacentHTML('beforeend', lista);
    }).catch(() => { paisesTriCargados = null; });
  }
  return paisesTriCargados;
}

async function cargarTriangulaciones() {
  const destino = $('#r-triangulaciones');
  cargarFiltrosTri();
  const ncmTri = $('#tr-ncm').value.trim();
  if (ncmTri && !/^(\d{4}|\d{6}|\d{8})$/.test(ncmTri.replace(/\./g, ''))) {
    return mensaje(destino, 'La NCM va por partida completa (4 dígitos), subpartida (6) o NCM (8), o vacía para todas.', true);
  }
  mensaje(destino, 'Cargando triangulaciones...', false);

  try {
    const rows = await api('/triangulaciones', {
      periodo: periodo(), ncm: ncmTri, origen: $('#tr-origen').value, procedencia: $('#tr-proc').value,
      excluir_zonas: $('#tr-zonas').checked ? '1' : '0',
      orden: triEstado.orden, dir: triEstado.dir, limite: triEstado.limite,
    });
    if (!rows || rows.length === 0) {
      return mensaje(destino, 'No hay triangulaciones con esos filtros en el periodo elegido.');
    }

    const totalItems = rows.reduce((s, r) => s + (Number(r.items) || 0), 0);
    const totalFob = rows.reduce((s, r) => s + (Number(r.fob_usd) || 0), 0);

    const filas = rows.map((r) => `
      <tr>
        <td><a href="#" class="ncm-link codigo" data-ncm="${esc(r.ncm)}">${esc(r.ncm)}</a></td>
        <td>${codigo(r.pais_origen, r.pais_origen_desc)}</td>
        <td>${codigo(r.pais_procedencia, r.pais_procedencia_desc)}</td>
        <td class="n">${num(r.items)}</td>
        <td class="n">${usd(r.fob_usd)}</td>
      </tr>`);

    filas.push(`
      <tr class="total">
        <td colspan="3">Total (${rows.length} operaciones)</td>
        <td class="n">${num(totalItems)}</td>
        <td class="n">${usd(totalFob)}</td>
      </tr>`);

    const barraAcciones = `
      <div class="despacho-acciones" style="margin-bottom: 12px; display: flex; justify-content: flex-end; gap: 0.5rem;">
        <button type="button" id="b-triangulaciones-excel" class="btn-secundario">Exportar (CSV)</button>
        <button type="button" id="b-triangulaciones-pdf" class="btn-secundario">Imprimir</button>
      </div>`;

    const encabezadoReporte = `
      <div class="reporte-print-header" style="margin-bottom: 0.75rem;">
        <h2 style="margin: 0 0 0.25rem 0;">Consulta de Triangulaciones</h2>
        <p style="margin: 0; color: #555; font-size: 0.9rem;">
          <strong>Criterio:</strong> Origen distinto a procedencia · 
          <strong>Período:</strong> ${periodo() ? mes(periodo()) : 'Todos'}${textoFiltrosTri() ? ` · ${esc(textoFiltrosTri())}` : ''}
        </p>
      </div>`;

    // Encabezados con orden: clic = ordena por esa columna; otro clic invierte
    const columnas = TRI_COLUMNAS.map((c) => {
      const activa = c.orden === triEstado.orden;
      const flecha = activa ? (triEstado.dir === 'asc' ? ' ▲' : ' ▼') : '';
      const sentido = activa ? (triEstado.dir === 'asc' ? 'ascending' : 'descending') : 'none';
      return { n: c.n, titulo: `<button type="button" class="orden${activa ? ' activa' : ''}" data-orden="${c.orden}" aria-sort="${sentido}" title="Ordenar por ${c.titulo}">${c.titulo}${flecha}</button>` };
    });
    const aviso = rows.length >= triEstado.limite
      ? `<p class="nota">Se muestran las primeras ${num(triEstado.limite)} combinaciones según el orden elegido. Usá los filtros para acotar.</p>` : '';

    destino.innerHTML = barraAcciones + encabezadoReporte + tabla(columnas, filas) + aviso;

    // Evento Imprimir / PDF
    const btnTriPdf = document.getElementById('b-triangulaciones-pdf');
    if (btnTriPdf) {
      btnTriPdf.onclick = () => {
        const titOriginal = document.title;
        document.title = `Triangulaciones_${periodo() || 'Todos'}`;
        window.print();
        document.title = titOriginal;
      };
    }

    // Evento Exportar Excel (CSV)
    const btnTriXls = document.getElementById('b-triangulaciones-excel');
    if (btnTriXls) {
      btnTriXls.onclick = () => {
        const limpiar = (val) => {
          if (val === null || val === undefined) return '';
          return String(val).split('"').join('""').split('\n').join(' ').split('\r').join('').trim();
        };

        const lineas = [
          ['SISTEMA COMEX - CONSULTA DE TRIANGULACIONES'],
          ['Periodo', periodo() ? mes(periodo()) : 'Todos'],
          ['Criterio', 'Origen distinto de procedencia'],
          ['Filtros', textoFiltrosTri() || 'Ninguno'],
          ['Orden', `${TRI_COLUMNAS.find((c) => c.orden === triEstado.orden).titulo} ${triEstado.dir === 'asc' ? 'ascendente' : 'descendente'}`],
          [],
          ['NCM', 'Pais Origen', 'Codigo Origen', 'Pais Procedencia', 'Codigo Procedencia', 'Items', 'FOB USD']
        ];

        rows.forEach((r) => {
          lineas.push([
            r.ncm,
            r.pais_origen_desc || r.pais_origen,
            r.pais_origen,
            r.pais_procedencia_desc || r.pais_procedencia,
            r.pais_procedencia,
            r.items,
            importe(r.fob_usd)
          ]);
        });

        lineas.push([]);
        lineas.push(['TOTAL', '', '', '', '', totalItems, importe(totalFob)]);

        const csvContent = '\uFEFF' + lineas
          .map((fila) => fila.map((col) => '"' + limpiar(col) + '"').join(';'))
          .join('\r\n');

        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const enlace = document.createElement('a');
        enlace.href = URL.createObjectURL(blob);
        enlace.setAttribute('download', `Triangulaciones_${periodo() || 'Todos'}.csv`);
        document.body.appendChild(enlace);
        enlace.click();
        document.body.removeChild(enlace);
        setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
      };
    }
  } catch (err) {
    mensaje(destino, err.message, true);
  }
}

function textoFiltrosTri() {
  const sel = (id) => ($(id).value ? $(id).selectedOptions[0].textContent : '');
  return [
    $('#tr-ncm').value.trim() && `NCM ${$('#tr-ncm').value.trim()}`,
    sel('#tr-origen') && `Origen ${sel('#tr-origen')}`,
    sel('#tr-proc') && `Procedencia ${sel('#tr-proc')}`,
    $('#tr-zonas').checked ? 'Sin AAE ni zonas francas argentinas' : 'Incluye AAE y zonas francas argentinas',
  ].filter(Boolean).join(' · ');
}

$('#f-tri').addEventListener('submit', (e) => { e.preventDefault(); cargarTriangulaciones(); });
$('#tr-zonas').addEventListener('change', () => cargarTriangulaciones());
$('#b-limpiar-tri').addEventListener('click', () => {
  $('#tr-ncm').value = '';
  $('#tr-origen').value = '';
  $('#tr-proc').value = '';
  $('#tr-zonas').checked = true;
  Object.assign(triEstado, { orden: 'fob', dir: 'desc' });
  cargarTriangulaciones();
});

// Clic en un encabezado: ordena; los textos empiezan A-Z y los números de mayor a menor
$('#r-triangulaciones').addEventListener('click', (e) => {
  const boton = e.target.closest('button[data-orden]');
  if (!boton) return;
  const orden = boton.dataset.orden;
  if (orden === triEstado.orden) triEstado.dir = triEstado.dir === 'asc' ? 'desc' : 'asc';
  else Object.assign(triEstado, { orden, dir: ['items', 'fob'].includes(orden) ? 'desc' : 'asc' });
  cargarTriangulaciones();
});

// Clic en NCM dentro de triangulaciones para ir a Precios por NCM
$('#r-triangulaciones').addEventListener('click', (e) => {
  const link = e.target.closest('[data-ncm]');
  if (!link) return;
  e.preventDefault();
  $('#ncm').value = link.dataset.ncm;
  document.querySelector('[data-panel="p-ncm"]').click();
  copiarFiltros('fs', 'fn').then(() => $('#f-ncm').requestSubmit());
});

// ---------- matriz ----------
// Paleta categórica validada (orden fijo) + gris para "Resto". El color sigue a
// la categoría, no a su ranking: se asigna por orden de total y se mantiene al
// cambiar de vista US$/%.
const COLORES = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6'];
const GRIS_RESTO = '#a3a29b';
const millones = (v) => `US$ ${fmtNum.format(Math.round(v / 1e5) / 10)} M`;
const pct = (v) => `${fmtNum.format(Math.round(v * 10) / 10)} %`;

const matrizEstado = { cargada: false, nivel: 'seccion', seccion: null, vista: 'usd', grupos: null, datos: null, grafico: null, colores: {} };

async function cargarMatriz() {
  const destino = $('#r-matriz');
  const params = { nivel: matrizEstado.nivel, seccion: matrizEstado.seccion };
  if (matrizEstado.grupos) params.grupos = matrizEstado.grupos.join(',');
  mensaje(destino, 'Calculando…');
  try {
    matrizEstado.datos = await api('/matriz', params);
    matrizEstado.cargada = true;
    if (!matrizEstado.grupos) matrizEstado.grupos = matrizEstado.datos.grupos.filter((g) => g.incluido).map((g) => g.codigo);
    dibujarMatriz();
  } catch (err) {
    mensaje(destino, err.message, true);
  }
}

// Textos y grilla de los gráficos: Chart.js los dibuja dentro del canvas, así que
// el modo oscuro del navegador no los puede aclarar. Un gris intermedio se lee sobre
// fondo blanco y sobre fondo oscuro (contraste ~3,9:1 y ~4,4:1); la grilla, gris translúcido.
const TEXTO_GRAFICO = '#768390';
const GRILLA_GRAFICO = 'rgba(128, 128, 128, 0.25)';

function dibujarMatriz() {
  const d = matrizEstado.datos;
  const vista = matrizEstado.vista;

  // Miga de pan
  $('#m-miga').innerHTML = d.nivel === 'capitulo'
    ? `<a href="#" data-volver>Secciones</a><span class="sep">›</span>${esc(d.seccion.codigo)} · ${esc(d.seccion.descrip)}`
    : 'Secciones de la NCM';

  // Grupos de operaciones (casillas)
  $('#m-grupos').innerHTML = '<legend>Operaciones incluidas</legend>' + d.grupos.map((g) => `
    <label><input type="checkbox" value="${esc(g.codigo)}" ${g.incluido ? 'checked' : ''}> ${esc(g.descrip)}</label>`).join('');

  const valor = (cat, p) => (vista === 'pct'
    ? (d.totales[p] ? (cat.por_periodo[p] * 100) / d.totales[p] : 0)
    : cat.por_periodo[p]);

  // Gráfico: las 7 categorías más grandes con color propio, el resto junto en gris
  // Las categorías con color se eligen la primera vez que se ve cada nivel y se
  // conservan: al tildar o destildar operaciones no cambian los colores.
  const orden = [...d.categorias].filter((c) => c.total > 0).sort((a, b) => b.total - a.total);
  const clave = `${d.nivel}|${matrizEstado.seccion || ''}`;
  if (!matrizEstado.colores[clave]) matrizEstado.colores[clave] = orden.slice(0, COLORES.length).map((c) => c.codigo);
  const elegidas = matrizEstado.colores[clave];
  const principales = elegidas.map((cod) => orden.find((c) => c.codigo === cod)).filter(Boolean);
  const resto = orden.filter((c) => !elegidas.includes(c.codigo));
  const datasets = principales.map((c, i) => ({
    label: `${c.codigo} ${c.descrip}`,
    codigo: c.codigo,
    data: d.periodos.map((p) => valor(c, p)),
    backgroundColor: COLORES[elegidas.indexOf(c.codigo)],
  }));
  if (resto.length) {
    datasets.push({
      label: `Resto (${resto.length})`,
      codigo: null,
      data: d.periodos.map((p) => resto.reduce((a, c) => a + valor(c, p), 0)),
      backgroundColor: GRIS_RESTO,
    });
  }
  datasets.forEach((ds) => Object.assign(ds, { borderColor: '#ffffff', borderWidth: { top: 2 }, borderSkipped: false, maxBarThickness: 120 }));

  if (matrizEstado.grafico) matrizEstado.grafico.destroy();
  matrizEstado.grafico = new Chart($('#m-grafico'), {
    type: 'bar',
    data: { labels: d.periodos.map(mes), datasets },
    options: {
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'nearest', intersect: true },
      scales: {
        x: { stacked: true, grid: { display: false }, ticks: { color: TEXTO_GRAFICO } },
        y: {
          stacked: true,
          max: vista === 'pct' ? 100 : undefined,
          grid: { color: GRILLA_GRAFICO },
          border: { display: false },
          ticks: { color: TEXTO_GRAFICO, callback: (v) => (vista === 'pct' ? `${v} %` : `${fmtNum.format(v / 1e6)} M`) },
        },
      },
      plugins: {
        legend: { position: 'bottom', labels: { boxWidth: 12, boxHeight: 12, color: TEXTO_GRAFICO, padding: 14 } },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const p = d.periodos[ctx.dataIndex];
              const usdVal = vista === 'pct' ? (ctx.raw * d.totales[p]) / 100 : ctx.raw;
              const parte = d.totales[p] ? (usdVal * 100) / d.totales[p] : 0;
              return ` ${ctx.dataset.label}: ${millones(usdVal)} (${pct(parte)})`;
            },
          },
        },
      },
      onClick: (evt, elementos) => {
        if (d.nivel !== 'seccion' || !elementos.length) return;
        const codigo = datasets[elementos[0].datasetIndex].codigo;
        if (codigo && codigo !== 'S/S') abrirSeccion(codigo);
      },
      onHover: (evt, elementos) => {
        evt.native.target.style.cursor = d.nivel === 'seccion' && elementos.length ? 'pointer' : 'default';
      },
    },
  });

  // Nota: qué queda afuera
  const excluidos = d.grupos.filter((g) => !g.incluido)
    .map((g) => `${g.descrip}: ${millones(Object.values(g.por_periodo).reduce((a, v) => a + v, 0))}`);
  $('#m-nota').textContent = 'FOB en dólares por mes de registro. Sólo importación a consumo: no incluye importación temporaria ni courier, que INDEC sí suma.'
    + (excluidos.length ? ` Fuera del gráfico en el período: ${excluidos.join('; ')}.` : '')
    + (d.nivel === 'seccion' ? ' Clic en una sección para ver sus capítulos.' : '');

  // Tabla con todas las categorías (vista accesible y exacta)
  const colorDe = new Map(principales.map((c) => [c.codigo, COLORES[elegidas.indexOf(c.codigo)]]));
  const filas = d.categorias.filter((c) => c.total > 0).sort((a, b) => b.total - a.total).map((c) => `
    <tr${d.nivel === 'seccion' && c.codigo !== 'S/S' ? ` class="clic" data-seccion="${esc(c.codigo)}"` : ''}>
      <td><span class="muestra" style="background:${colorDe.get(c.codigo) || GRIS_RESTO}"></span><span class="codigo">${esc(c.codigo)}</span></td>
      <td class="desc">${esc(c.descrip)}</td>
      ${d.periodos.map((p) => `<td class="n">${vista === 'pct' ? pct(valor(c, p)) : millones(c.por_periodo[p])}</td>`).join('')}
      <td class="n">${millones(c.total)}</td>
    </tr>`);
  const totalGeneral = Object.values(d.totales).reduce((a, v) => a + v, 0);
  filas.push(`<tr class="total"><td colspan="2">Total</td>
    ${d.periodos.map((p) => `<td class="n">${vista === 'pct' ? '100 %' : millones(d.totales[p])}</td>`).join('')}
    <td class="n">${millones(totalGeneral)}</td></tr>`);

  // 1. Barra de botones 
  const barraAcciones = `
    <div class="despacho-acciones" style="margin: 1.25rem 0 0.75rem 0; display: flex; justify-content: flex-end; gap: 0.5rem;">
      <button type="button" id="b-matriz-excel" class="btn-secundario">Exportar (CSV)</button>
      <button type="button" id="b-matriz-pdf" class="btn-secundario">Imprimir</button>
    </div>`;

  // 2. Encabezado visible al imprimir / PDF
  const encabezadoReporte = `
    <div class="reporte-print-header" style="margin-bottom: 0.75rem;">
      <h2 style="margin: 0 0 0.25rem 0;">Matriz COMEX - ${d.nivel === 'capitulo' ? `Capítulos de ${esc(d.seccion.codigo)}` : 'Secciones NCM'}</h2>
      <p style="margin: 0; color: #555; font-size: 0.9rem;">
        <strong>Nivel:</strong> ${d.nivel === 'capitulo' ? esc(d.seccion.descrip) : 'General por Secciones'} · 
        <strong>Vista:</strong> ${vista === 'pct' ? 'Porcentaje (%)' : 'Valores FOB (USD)'}
      </p>
    </div>`;

  // 3. Renderizar barra + encabezado + tabla
  $('#r-matriz').innerHTML = barraAcciones + encabezadoReporte + tabla([
    { titulo: d.nivel === 'capitulo' ? 'Cap.' : 'Sección' }, { titulo: 'Descripción' },
    ...d.periodos.map((p) => ({ titulo: mes(p), n: true })), { titulo: 'Total', n: true },
  ], filas);

  // 4. Funcionalidad de Imprimir / PDF
  const btnMatrizPdf = document.getElementById('b-matriz-pdf');
  if (btnMatrizPdf) {
    btnMatrizPdf.onclick = () => {
      const titOriginal = document.title;
      document.title = `Matriz_${d.nivel}_${matrizEstado.seccion || 'General'}`;
      window.print();
      document.title = titOriginal;
    };
  }

  // 5. Funcionalidad de Exportar Excel (CSV)
  const btnMatrizXls = document.getElementById('b-matriz-excel');
  if (btnMatrizXls) {
    btnMatrizXls.onclick = () => {
      const limpiar = (val) => {
        if (val === null || val === undefined) return '';
        return String(val).split('"').join('""').split('\n').join(' ').split('\r').join('').trim();
      };

      const lineas = [
        ['SISTEMA COMEX - MATRIZ'],
        ['Nivel', d.nivel === 'capitulo' ? `Capitulos de ${d.seccion.codigo} - ${d.seccion.descrip}` : 'Secciones NCM'],
        ['Vista', vista === 'pct' ? 'Porcentaje' : 'Valores FOB USD'],
        [],
        [
          d.nivel === 'capitulo' ? 'Capitulo' : 'Seccion',
          'Descripcion',
          ...d.periodos.map(p => mes(p)),
          'Total'
        ]
      ];

      // Filas de datos
      d.categorias.filter((c) => c.total > 0).sort((a, b) => b.total - a.total).forEach((c) => {
        lineas.push([
          c.codigo,
          c.descrip,
          ...d.periodos.map((p) => {
            const v = valor(c, p);
            return vista === 'pct' ? `${(Math.round(v * 10) / 10).toString().replace('.', ',')} %` : (Math.round(v * 100) / 100).toString().replace('.', ',');
          }),
          vista === 'pct' ? '' : (Math.round(c.total * 100) / 100).toString().replace('.', ',')
        ]);
      });

      // Fila de totales
      lineas.push([]);
      lineas.push([
        'TOTAL',
        '',
        ...d.periodos.map((p) => vista === 'pct' ? '100 %' : (Math.round(d.totales[p] * 100) / 100).toString().replace('.', ',')),
        vista === 'pct' ? '100 %' : (Math.round(totalGeneral * 100) / 100).toString().replace('.', ',')
      ]);

      const csvContent = '\uFEFF' + lineas
        .map((fila) => fila.map((col) => '"' + limpiar(col) + '"').join(';'))
        .join('\r\n');

      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const enlace = document.createElement('a');
      enlace.href = URL.createObjectURL(blob);
      enlace.setAttribute('download', `Matriz_${d.nivel}_${matrizEstado.seccion || 'General'}.csv`);
      document.body.appendChild(enlace);
      enlace.click();
      document.body.removeChild(enlace);
      setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
    };
  }
}

function abrirSeccion(codigo) {
  matrizEstado.nivel = 'capitulo';
  matrizEstado.seccion = codigo;
  cargarMatriz();
}

$('#m-miga').addEventListener('click', (e) => {
  if (!e.target.closest('[data-volver]')) return;
  e.preventDefault();
  matrizEstado.nivel = 'seccion';
  matrizEstado.seccion = null;
  cargarMatriz();
});

$('#r-matriz').addEventListener('click', (e) => {
  const fila = e.target.closest('[data-seccion]');
  if (fila) abrirSeccion(fila.dataset.seccion);
});

$('#m-grupos').addEventListener('change', () => {
  matrizEstado.grupos = [...document.querySelectorAll('#m-grupos input:checked')].map((i) => i.value);
  cargarMatriz();
});

document.querySelectorAll('[data-vista]').forEach((b) => b.addEventListener('click', () => {
  matrizEstado.vista = b.dataset.vista;
  document.querySelectorAll('[data-vista]').forEach((x) => x.setAttribute('aria-pressed', x === b));
  if (matrizEstado.datos) dibujarMatriz();
}));

cargarPeriodos().then(cargarTablero);   // el Tablero es la pestaña de inicio; la lista de despachos se carga al abrir su pestaña

// ---------- tablero ----------
// Indicadores del período, participación por país (mosaico), evolución
// mensual, ranking de NCM y de aduanas. Todo se puede tocar: un país filtra el
// tablero, un mes cambia el período, una NCM o una aduana abre sus despachos.
const tbEstado = { periodo: undefined, pais: '', ncm: '', grupos: null, datos: null, graficos: [], pedido: 0, filtrosListos: false };
// Paleta propia de la página: la de la Matriz más tres tonos, y gris para "Resto"
const PALETA_MOSAICO = [...COLORES, '#0e9aa7', '#b4552d', '#5b6b74', GRIS_RESTO];
const TEXTO_OSCURO = new Set(['#eda100', '#e87ba4', GRIS_RESTO]);
const AZUL_TABLERO = '#2a78d6';
const enMillones = (v) => fmtNum.format(Math.round(v / 1e5) / 10);

function prepararFiltrosTablero() {
  if (tbEstado.filtrosListos) return;
  tbEstado.filtrosListos = true;
  obtenerCatalogos().then((c) => {
    $('#tb-pais').insertAdjacentHTML('beforeend', opcionesDe(c.paises, (p) => `${p.descrip} (${p.codigo})`));
    if (tbEstado.pais) $('#tb-pais').value = tbEstado.pais;
  }).catch(() => {});
}

async function cargarTablero() {
  prepararFiltrosTablero();
  const destino = $('#r-tablero');
  const pedido = ++tbEstado.pedido;
  tbEstado.periodo = periodo();
  destino.innerHTML = '<p class="nota">Armando el tablero (la primera vez de cada combinación tarda unos segundos)…</p>';
  try {
    const d = await api('/tablero', { periodo: periodo(), pais: tbEstado.pais, ncm: tbEstado.ncm, grupos: tbEstado.grupos?.join(',') });
    if (pedido !== tbEstado.pedido) return;
    tbEstado.datos = d;
    dibujarTablero(d);
  } catch (err) {
    if (pedido === tbEstado.pedido) mensaje(destino, err.message, true);
  }
}

function variacion(actual, anterior, perAnterior) {
  if (!anterior || !Number(anterior)) return '';
  const v = (Number(actual) - Number(anterior)) / Number(anterior);
  const sube = v >= 0;
  return `<div class="variacion ${sube ? 'text-success' : 'text-danger'}">${sube ? '▲' : '▼'} ${fmtNum.format(Math.abs(Math.round(v * 1000) / 10))} % vs ${mes(perAnterior)}</div>`;
}

function tarjetaKpi(icono, valor, nombre, extra = '') {
  return `<div class="col-6 col-lg-3"><div class="kpi"><i class="bi ${icono} icono"></i>
    <div><div class="valor">${valor}</div><div class="nombre">${nombre}</div>${extra}</div></div></div>`;
}

// Casillas de grupos de destinación, las mismas de la Matriz. Por defecto quedan
// afuera la energía por redes (IC01) y el egreso de Tierra del Fuego.
function dibujarGruposTablero(grupos) {
  if (!tbEstado.grupos) tbEstado.grupos = grupos.filter((g) => g.incluido).map((g) => g.codigo);
  $('#tb-grupos').innerHTML = '<legend class="float-none w-auto px-2 fs-7 fw-bold text-uppercase text-secondary mb-0">Operaciones incluidas</legend>'
    + grupos.map((g) => `<label class="me-3 small"><input type="checkbox" class="form-check-input me-1" value="${esc(g.codigo)}" ${g.incluido ? 'checked' : ''}>${esc(g.descrip)}</label>`).join('');
}
$('#tb-grupos').addEventListener('change', () => {
  tbEstado.grupos = [...document.querySelectorAll('#tb-grupos input:checked')].map((i) => i.value);
  cargarTablero();
});

function dibujarTablero(d) {
  tbEstado.graficos.forEach((g) => g.destroy());
  tbEstado.graficos = [];
  dibujarGruposTablero(d.grupos);
  const k = d.indicadores;
  const a = k.anterior;
  const per = periodo() ? mes(periodo()) : 'todos los meses cargados';
  const filtros = [d.filtros.pais && (d.paises.find((p) => p.codigo === d.filtros.pais)?.descrip || `país ${d.filtros.pais}`),
    d.filtros.ncm_descripcion].filter(Boolean);
  const excluidos = d.grupos.filter((g) => !g.incluido).map((g) => g.descrip.replace(/ \(.*\)$/, '').toLowerCase());
  $('#tb-subtitulo').textContent = `FOB declarado en millones de US$ · ${per}${filtros.length ? ` · ${filtros.join(' · ')}` : ''}${excluidos.length ? ` · sin ${excluidos.join(' ni ')}` : ''}`;
  if (d.meses.length) $('#tb-actualizado').textContent = `Meses cargados: ${mes(d.meses[0].periodo)} a ${mes(d.meses[d.meses.length - 1].periodo)}`;

  if (!Number(k.items)) {
    return mensaje($('#r-tablero'), 'No hay importaciones con esos filtros en el período elegido.');
  }
  $('#r-tablero').innerHTML = `
    <div class="row g-3 mb-3">
      ${tarjetaKpi('bi-cash-stack', enMillones(k.fob), 'Impo (mill. US$ FOB)', variacion(k.fob, a?.fob, k.periodo_anterior))}
      ${tarjetaKpi('bi-file-earmark-text', num(k.despachos), 'Despachos', variacion(k.despachos, a?.despachos, k.periodo_anterior))}
      ${tarjetaKpi('bi-building', num(k.importadores), 'Importadores', variacion(k.importadores, a?.importadores, k.periodo_anterior))}
      ${tarjetaKpi('bi-globe-americas', num(k.paises), 'Países de origen', variacion(k.paises, a?.paises, k.periodo_anterior))}
    </div>
    <div class="row g-3 mb-3">
      <div class="col-lg-6"><div class="tb-tarjeta"><h3>Participación por país de origen · top 10 (% US$)${tbEstado.pais ? ' · clic de nuevo para ver todos' : ''}</h3><div class="mosaico" id="tb-mosaico"></div></div></div>
      <div class="col-lg-6"><div class="tb-tarjeta"><h3>Importaciones por mes (mill. US$ FOB)</h3><div style="height:340px"><canvas id="tb-meses"></canvas></div></div></div>
    </div>
    <div class="row g-3 mb-2">
      <div class="col-lg-7"><div class="tb-tarjeta"><h3>Ranking por NCM (mill. US$) · clic para ver los despachos</h3>
        <div class="ranking-scroll"><div style="height:${Math.max(200, d.ncm.length * 26)}px"><canvas id="tb-ncm-grafico"></canvas></div></div></div></div>
      <div class="col-lg-5"><div class="tb-tarjeta"><h3>Aduanas (mill. US$) · clic para ver los despachos</h3>
        <div style="height:${Math.max(200, d.aduanas.length * 28)}px"><canvas id="tb-aduanas"></canvas></div></div></div>
    </div>
    <p class="tb-nota mt-2 mb-0">Fuente: archivos mensuales de importaciones de ARCA. Valores <strong>FOB</strong> por ítem (VUCE e INDEC publican CIF: sus totales son más altos).
      Por defecto no se suman la energía eléctrica por redes (IC01, despachos por estimación) ni el egreso de Tierra del Fuego, igual que en la Matriz.
      A diferencia de los tableros oficiales, estos datos llegan hasta cada despacho e importador.</p>`;

  dibujarMosaico($('#tb-mosaico'), d.paises);

  const color = AZUL_TABLERO;
  const ejeMillones = { grid: { color: GRILLA_GRAFICO }, border: { display: false }, ticks: { color: TEXTO_GRAFICO, callback: (v) => enMillones(v) } };
  const cursor = (evt, els) => { evt.native.target.style.cursor = els.length ? 'pointer' : 'default'; };

  // Meses: el elegido, resaltado; clic = elegir ese período
  tbEstado.graficos.push(new Chart($('#tb-meses'), {
    type: 'bar',
    data: {
      labels: d.meses.map((m) => mes(m.periodo)),
      datasets: [{ data: d.meses.map((m) => m.fob), backgroundColor: d.meses.map((m) => (!periodo() || String(m.periodo) === periodo() ? color : '#bcd3f2')), borderRadius: 3 }],
    },
    options: {
      maintainAspectRatio: false, animation: false,
      scales: { x: { grid: { display: false }, ticks: { color: TEXTO_GRAFICO } }, y: ejeMillones },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ` ${millones(c.raw)} · ${num(d.meses[c.dataIndex].despachos)} despachos` } } },
      onHover: cursor,
      onClick: (evt, els) => {
        if (!els.length) return;
        const p = String(d.meses[els[0].index].periodo);
        $('#periodo').value = $('#periodo').value === p ? '' : p;   // otro clic en el mismo mes vuelve a "Todos"
        $('#periodo').dispatchEvent(new Event('change'));
      },
    },
  }));

  // Ranking de NCM: clic = despachos de esa NCM (y del país, si hay uno elegido)
  tbEstado.graficos.push(new Chart($('#tb-ncm-grafico'), {
    type: 'bar',
    // En pantallas angostas, sólo el código (la descripción completa está en el globo)
    data: { labels: d.ncm.map((n) => (window.innerWidth < 768 ? n.ncm : `${n.ncm} - ${corto(n.descripcion, 38)}`)), datasets: [{ data: d.ncm.map((n) => n.fob), backgroundColor: color, borderRadius: 2 }] },
    options: {
      indexAxis: 'y', maintainAspectRatio: false, animation: false,
      scales: { x: { ...ejeMillones, position: 'top' }, y: { grid: { display: false }, ticks: { color: TEXTO_GRAFICO, font: { size: 11 }, autoSkip: false } } },
      plugins: { legend: { display: false }, tooltip: { callbacks: { title: (c) => `${d.ncm[c[0].dataIndex].ncm} - ${corto(d.ncm[c[0].dataIndex].descripcion, 60)}`, label: (c) => ` ${millones(c.raw)} · ${num(d.ncm[c.dataIndex].items)} ítems` } } },
      onHover: cursor,
      onClick: (evt, els) => {
        if (!els.length) return;
        const n = d.ncm[els[0].index];
        irADespachos({ ncm: n.ncm.replace(/\./g, ''), etiqueta: `NCM ${n.ncm}` });
      },
    },
  }));

  // Aduanas: clic = despachos de esa aduana con los filtros del tablero
  tbEstado.graficos.push(new Chart($('#tb-aduanas'), {
    type: 'bar',
    data: { labels: d.aduanas.map((x) => `${x.descrip || x.codigo} (${x.codigo})`), datasets: [{ data: d.aduanas.map((x) => x.fob), backgroundColor: '#1baf7a', borderRadius: 2 }] },
    options: {
      indexAxis: 'y', maintainAspectRatio: false, animation: false,
      scales: { x: { ...ejeMillones, position: 'top' }, y: { grid: { display: false }, ticks: { color: TEXTO_GRAFICO, font: { size: 11 }, autoSkip: false } } },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ` ${millones(c.raw)} · ${num(d.aduanas[c.dataIndex].despachos)} despachos` } } },
      onHover: cursor,
      onClick: (evt, els) => {
        if (!els.length) return;
        const x = d.aduanas[els[0].index];
        irADespachos({ ncm: d.filtros.ncm, aduana: x.codigo, etiqueta: tbEstado.ncm ? `NCM ${tbEstado.ncm}` : '' });
      },
    },
  }));
}

// Mosaico (treemap) "squarified": rectángulos proporcionales al FOB, lo más
// cuadrados posible. Sin bibliotecas: posiciones en porcentaje del contenedor.
function dibujarMosaico(contenedor, paises) {
  const W = contenedor.clientWidth || 600;
  const H = contenedor.clientHeight || 340;
  const total = paises.reduce((s, p) => s + p.fob, 0);
  const items = paises.map((p, i) => ({ ...p, area: (p.fob / total) * W * H, color: p.codigo ? PALETA_MOSAICO[i % 10] : GRIS_RESTO }));
  const celdas = [];
  let x = 0; let y = 0; let w = W; let h = H;
  const peor = (fila, lado) => {
    const s = fila.reduce((t, r) => t + r.area, 0);
    return Math.max(...fila.map((r) => Math.max((lado * lado * r.area) / (s * s), (s * s) / (lado * lado * r.area))));
  };
  let restantes = items.slice();
  while (restantes.length) {
    const lado = Math.min(w, h);
    const fila = [restantes[0]];
    let i = 1;
    while (i < restantes.length && peor([...fila, restantes[i]], lado) <= peor(fila, lado)) fila.push(restantes[i++]);
    restantes = restantes.slice(i);
    const s = fila.reduce((t, r) => t + r.area, 0);
    if (w >= h) {             // columna a la izquierda
      const ancho = s / h;
      let yy = y;
      fila.forEach((r) => { const alto = r.area / ancho; celdas.push({ ...r, x, y: yy, w: ancho, h: alto }); yy += alto; });
      x += ancho; w -= ancho;
    } else {                  // fila arriba
      const alto = s / w;
      let xx = x;
      fila.forEach((r) => { const ancho = r.area / alto; celdas.push({ ...r, x: xx, y, w: ancho, h: alto }); xx += ancho; });
      y += alto; h -= alto;
    }
  }
  contenedor.innerHTML = celdas.map((c) => `
    <div class="celda${TEXTO_OSCURO.has(c.color) ? ' oscuro-texto' : ''}${tbEstado.pais && c.codigo !== tbEstado.pais ? ' apagada' : ''}" data-pais="${esc(c.codigo || '')}"
      style="left:${(c.x / W) * 100}%;top:${(c.y / H) * 100}%;width:${(c.w / W) * 100}%;height:${(c.h / H) * 100}%;background:${c.color}"
      title="${esc(c.descrip)}: ${millones(c.fob)} (${pct(c.participacion * 100)})${c.codigo ? (c.codigo === tbEstado.pais ? ' · clic para quitar el filtro' : ' · clic para filtrar el tablero') : ''}">
      ${c.w > 46 && c.h > 30 ? `<span>${esc(c.descrip)}</span>` : ''}${c.w > 40 && c.h > 46 ? `<span class="pct">${pct(c.participacion * 100)}</span>` : ''}
    </div>`).join('');
}

$('#r-tablero').addEventListener('click', (e) => {
  const celda = e.target.closest('.celda[data-pais]');
  if (!celda || !celda.dataset.pais) return;
  tbEstado.pais = tbEstado.pais === celda.dataset.pais ? '' : celda.dataset.pais;   // otro clic quita el filtro
  $('#tb-pais').value = tbEstado.pais;
  cargarTablero();
});

$('#f-tablero').addEventListener('submit', (e) => {
  e.preventDefault();
  tbEstado.pais = $('#tb-pais').value;
  tbEstado.ncm = $('#tb-ncm').value.trim();
  cargarTablero();
});
$('#b-limpiar-tablero').addEventListener('click', () => {
  $('#f-tablero').reset();
  tbEstado.pais = '';
  tbEstado.ncm = '';
  tbEstado.grupos = null;   // vuelve a los de por defecto
  cargarTablero();
});

// Lleva a la pestaña Despacho con la lista filtrada por lo que se tocó en el tablero
function irADespachos({ ncm, aduana, etiqueta }) {
  const pais = tbEstado.pais;
  const nombrePais = pais ? (tbEstado.datos.paises.find((p) => p.codigo === pais)?.descrip || pais) : '';
  const partes = [etiqueta, pais && `origen ${nombrePais}`].filter(Boolean);
  // Los grupos del tablero también filtran la lista, para que los despachos sumen lo mismo
  const todos = tbEstado.datos.grupos.every((g) => g.incluido);
  if (!todos) partes.push(`sólo ${tbEstado.datos.grupos.filter((g) => g.incluido).map((g) => g.descrip.replace(/ \(.*\)$/, '').toLowerCase()).join(', ')}`);
  listaEstado.extra = (ncm || pais || !todos)
    ? { ncm: ncm || undefined, origen: pais || undefined, grupos: todos ? undefined : tbEstado.grupos.join(','), etiqueta: partes.join(' · ') }
    : null;
  $('#f-lista').reset();
  listaEstado.orden = 'despacho';
  listaEstado.dir = 'desc';
  prepararFiltrosLista();
  const abrir = () => {
    if (aduana) $('#li-aduana').value = aduana;
    listaEstado.cargada = true;   // para que la pestaña no la cargue dos veces
    document.querySelector('[data-panel="p-despacho"]').click();
    cargarLista();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  // La lista de aduanas se llena con el catálogo: se espera a tenerlo
  if (aduana) obtenerCatalogos().then(() => setTimeout(abrir, 0)).catch(abrir);
  else abrir();
}

// El mosaico se redibuja si cambia el ancho de la ventana
let tbRedibujo = null;
window.addEventListener('resize', () => {
  clearTimeout(tbRedibujo);
  tbRedibujo = setTimeout(() => { if (tbEstado.datos && $('#tb-mosaico')) dibujarMosaico($('#tb-mosaico'), tbEstado.datos.paises); }, 200);
});

// ---------- cotizaciones (tipo de cambio aduanero de ARCA) ----------
// La API lee la página de cotizaciones MARIA de ARCA para la fecha de despacho
// elegida; el tipo VENDEDOR es el que se usa al liquidar y va resaltado.
const coEstado = { datos: null, cargada: false, pedido: 0 };
const hoyAr = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const fechaAr = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const tc = (v, dec = 4) => new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: dec }).format(v);

async function cargarCotizaciones() {
  const destino = $('#r-cotizaciones');
  if (!$('#co-fecha').value) $('#co-fecha').value = hoyAr();
  $('#co-fecha').max = hoyAr();
  $('#co-siguiente').disabled = $('#co-fecha').value >= hoyAr();
  coEstado.cargada = true;
  const pedido = ++coEstado.pedido;
  destino.innerHTML = '<p class="nota">Consultando la página de cotizaciones de ARCA (puede tardar unos segundos)…</p>';
  try {
    const r = await api('/cotizaciones', { fecha: $('#co-fecha').value });
    if (pedido !== coEstado.pedido) return;
    coEstado.datos = r;
    dibujarCotizaciones();
  } catch (err) {
    if (pedido === coEstado.pedido) mensaje(destino, err.message, true);
  }
}

function monedasOrdenadas() {
  const texto = $('#co-buscar').value.trim().toUpperCase();
  return coEstado.datos.monedas
    .filter((m) => !texto || m.codigo.includes(texto) || (m.descripcion || '').toUpperCase().includes(texto))
    .sort((a, b) => (a.codigo === 'DOL' ? -1 : b.codigo === 'DOL' ? 1 : (a.descripcion || a.codigo).localeCompare(b.descripcion || b.codigo, 'es')));
}

function dibujarCotizaciones() {
  const r = coEstado.datos;
  const destino = $('#r-cotizaciones');
  const lista = monedasOrdenadas();
  const variacion = (v) => {
    if (v === null || v === undefined) return '<span class="text-secondary">—</span>';
    if (Math.abs(v) < 0.00005) return '<span class="text-secondary">0 %</span>';
    return `<span class="${v > 0 ? 'text-danger' : 'text-success'}">${v > 0 ? '▲' : '▼'} ${fmtNum.format(Math.round(Math.abs(v) * 10000) / 100)} %</span>`;
  };
  const filas = lista.map((m) => `<tr class="${m.codigo === 'DOL' ? 'dolar' : ''}">
    <td class="codigo">${esc(m.codigo)}</td>
    <td>${esc(m.descripcion)}</td>
    <td class="n vendedor">$ ${tc(m.vendedor)}</td>
    <td class="n">$ ${tc(m.comprador)}</td>
    <td class="n">${tc(m.pase_vendedor, 6)}</td>
    <td class="n">${variacion(m.variacion_vendedor)}</td></tr>`);
  const avisoFecha = r.fecha_publicacion !== sumarDiasFecha(r.fecha_despacho, -1)
    ? ` <span class="badge text-bg-warning">la última publicación antes del ${fechaAr(r.fecha_despacho)}</span>` : '';
  destino.innerHTML = `
    <div class="d-flex flex-wrap justify-content-between align-items-end gap-2 mb-2">
      <div>
        <h3 class="h6 fw-bold mb-1">Para despachos del ${fechaAr(r.fecha_despacho)} · publicado por ARCA el ${fechaAr(r.fecha_publicacion)}${avisoFecha}</h3>
        <p class="small text-secondary mb-0">${num(lista.length)} de ${num(r.monedas.length)} monedas · Tipo de cambio en pesos; pase = moneda / dólar vendedor${r.fecha_publicacion_anterior ? ` · Variación contra la publicación del ${fechaAr(r.fecha_publicacion_anterior)}` : ''}</p>
      </div>
      <div class="d-flex gap-2">
        <button type="button" id="b-cotizaciones-excel" class="btn btn-sm btn-outline-secondary">Exportar (CSV)</button>
        <button type="button" class="btn btn-sm btn-outline-secondary" onclick="window.print()">Imprimir</button>
      </div>
    </div>`
    + (lista.length
      ? tabla([{ titulo: 'Código' }, { titulo: 'Moneda' }, { titulo: '<span class="vendedor">Vendedor</span>', n: true },
        { titulo: 'Comprador', n: true }, { titulo: 'Pase vendedor', n: true }, { titulo: 'Variación vendedor', n: true }], filas)
        .replace('<th class="n"><span class="vendedor">Vendedor</span></th>', '<th class="n vendedor">Vendedor</th>')
      : '<p class="nota">Ninguna moneda coincide con la búsqueda.</p>')
    + `<p class="tb-nota mt-2 mb-0">Fuente: ${esc(r.fuente)}. Es el tipo de cambio para liquidar en el SIM; la liquidación oficial la hace el SIM de Aduana.</p>`;
}

function sumarDiasFecha(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function exportarCotizaciones() {
  const r = coEstado.datos;
  const lineas = [
    ['SISTEMA COMEX - TIPO DE CAMBIO ADUANERO'],
    ['Despachos del', fechaAr(r.fecha_despacho)], ['Publicado por ARCA el', fechaAr(r.fecha_publicacion)], [],
    ['Codigo', 'Moneda', 'Vendedor', 'Comprador', 'Pase vendedor', 'Pase comprador', 'Variacion vendedor %'],
    ...monedasOrdenadas().map((m) => [m.codigo, m.descripcion, importe(m.vendedor), importe(m.comprador),
      String(m.pase_vendedor).replace('.', ','), String(m.pase_comprador).replace('.', ','),
      m.variacion_vendedor === null ? '' : importe(m.variacion_vendedor * 100)]),
  ];
  const csv = '﻿' + lineas.map((f) => f.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const enlace = document.createElement('a');
  enlace.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  enlace.download = `TipoCambio_${r.fecha_despacho}.csv`;
  enlace.click();
  setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
}

$('#f-cotizaciones').addEventListener('submit', (e) => { e.preventDefault(); cargarCotizaciones(); });
$('#co-fecha').addEventListener('change', () => { if ($('#co-fecha').value) cargarCotizaciones(); });
$('#co-anterior').addEventListener('click', () => { $('#co-fecha').value = sumarDiasFecha($('#co-fecha').value || hoyAr(), -1); cargarCotizaciones(); });
$('#co-siguiente').addEventListener('click', () => {
  const siguiente = sumarDiasFecha($('#co-fecha').value || hoyAr(), 1);
  if (siguiente > hoyAr()) return;
  $('#co-fecha').value = siguiente;
  cargarCotizaciones();
});
$('#co-hoy').addEventListener('click', () => { $('#co-fecha').value = hoyAr(); cargarCotizaciones(); });
$('#co-buscar').addEventListener('input', () => { if (coEstado.datos) dibujarCotizaciones(); });
$('#r-cotizaciones').addEventListener('click', (e) => { if (e.target.id === 'b-cotizaciones-excel') exportarCotizaciones(); });
document.querySelector('[data-panel="p-cotizaciones"]').addEventListener('click', () => { if (!coEstado.cargada) cargarCotizaciones(); });

// ---------- autocompletado ----------
// Lista de sugerencias debajo de un campo mientras se escribe. Se maneja con
// el mouse o con el teclado (flechas, Enter, Escape). No usa <datalist>: el
// navegador filtra sus opciones por el texto escrito y esconde las NCM cuando
// se tipean sin puntos (847130 contra 8471.30.12).
function autocompletar(input, { minimo, buscar, alElegir }) {
  const caja = document.createElement('div');
  caja.className = 'ac';
  input.parentNode.insertBefore(caja, input);
  caja.appendChild(input);
  const lista = document.createElement('ul');
  lista.className = 'ac-lista';
  lista.setAttribute('role', 'listbox');
  lista.id = `${input.id}-sugerencias`;
  lista.hidden = true;
  caja.appendChild(lista);
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', lista.id);

  let opciones = [];
  let activa = -1;
  let espera = null;
  let pedido = 0;   // descarta respuestas que llegan después de una más nueva

  const cerrar = () => { lista.hidden = true; activa = -1; input.setAttribute('aria-expanded', 'false'); };
  // Cancela también una búsqueda en espera o en camino: si el usuario ya
  // buscó o apretó Escape, la lista no tiene que aparecer después
  const cancelar = () => { clearTimeout(espera); pedido += 1; cerrar(); };
  const marcar = (i) => {
    activa = i;
    [...lista.children].forEach((li, j) => li.setAttribute('aria-selected', j === i));
    if (lista.children[i]) lista.children[i].scrollIntoView({ block: 'nearest' });
  };
  const elegir = (i) => {
    const op = opciones[i];
    if (!op) return;
    input.value = op.valor;
    cancelar();
    if (alElegir) alElegir(op);
  };

  input.addEventListener('input', () => {
    clearTimeout(espera);
    const texto = input.value.trim();
    if (!minimo(texto)) { cerrar(); return; }
    espera = setTimeout(async () => {
      const n = ++pedido;
      try {
        const r = await buscar(texto);
        if (n !== pedido) return;
        opciones = r;
        if (opciones.length === 0) { cerrar(); return; }
        lista.innerHTML = opciones.map((o, i) => `<li role="option" data-i="${i}">
          <span class="ac-valor">${esc(o.valor)}</span><span class="ac-detalle">${esc(o.detalle || '')}</span></li>`).join('');
        lista.hidden = false;
        input.setAttribute('aria-expanded', 'true');
        activa = -1;
      } catch { cerrar(); }   // una sugerencia que falla no molesta al usuario
    }, 250);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { cancelar(); return; }
    if (lista.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); marcar(Math.min(activa + 1, opciones.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); marcar(Math.max(activa - 1, 0)); }
    else if (e.key === 'Enter' && activa >= 0) { e.preventDefault(); elegir(activa); }
  });
  // mousedown y no click: se dispara antes de que el campo pierda el foco
  lista.addEventListener('mousedown', (e) => {
    const li = e.target.closest('li[data-i]');
    if (!li) return;
    e.preventDefault();
    elegir(Number(li.dataset.i));
  });
  input.addEventListener('blur', () => setTimeout(cancelar, 100));
  input.closest('form')?.addEventListener('submit', cancelar);
}

// Despacho: desde año + aduana (5 caracteres)
autocompletar($('#nro'), {
  minimo: (t) => /^[0-9A-Za-z]{5,15}$/.test(t),
  buscar: async (t) => (await api('/sugerencias/despachos', { prefijo: t.toUpperCase(), periodo: periodo() }))
    .map((d) => ({ valor: d.nro_despacho, detalle: `${d.importador} · ${mes(d.periodo)}` })),
  alElegir: () => $('#f-despacho').requestSubmit(),
});

// Importador: desde 3 letras
autocompletar($('#q'), {
  minimo: (t) => t.length >= 3,
  buscar: async (t) => (await api('/sugerencias/importadores', { q: t })).map((i) => ({ valor: i.nombre, id: i.id })),
  // Elegir uno de la lista muestra sus despachos; "Buscar" con un texto filtra la grilla
  alElegir: (op) => abrirImportador(op.id, op.valor),
});

// NCM: 2 dígitos o más (con o sin puntos) o 3 letras de la descripción
const minimoNcm = (t) => /^[\d.]+$/.test(t) ? t.replace(/\./g, '').length >= 2 : t.length >= 3;
const buscarNcm = async (t) => (await api('/sugerencias/ncm', { q: t }))
  .map((n) => ({ valor: n.ncm, detalle: corto(n.descripcion, 80) }));
autocompletar($('#ncm'), { minimo: minimoNcm, buscar: buscarNcm, alElegir: () => $('#f-ncm').requestSubmit() });
autocompletar($('#desde'), { minimo: minimoNcm, buscar: buscarNcm });
autocompletar($('#tr-ncm'), { minimo: minimoNcm, buscar: buscarNcm, alElegir: () => $('#f-tri').requestSubmit() });
autocompletar($('#hasta'), { minimo: minimoNcm, buscar: buscarNcm });
autocompletar($('#tb-ncm'), { minimo: minimoNcm, buscar: buscarNcm, alElegir: () => $('#f-tablero').requestSubmit() });

// ---------- lupa: buscar NCM por palabras de la descripción ----------
// Un botón con una lupa al lado de cada campo de NCM abre un buscador por palabras
// clave. Elegir una posición la copia en ese campo (y, donde corresponde, consulta).
const lupaEstado = { input: null, alElegir: null, resultados: [], ultima: '' };
const modalLupa = () => bootstrap.Modal.getOrCreateInstance($('#m-lupa'));

function agregarLupa(input, alElegir) {
  const caja = input.closest('.ac') || input;
  const grupo = document.createElement('div');
  grupo.className = 'input-group';
  caja.parentNode.insertBefore(grupo, caja);
  grupo.appendChild(caja);
  const boton = document.createElement('button');
  boton.type = 'button';
  boton.className = 'btn btn-outline-secondary';
  boton.title = 'Buscar la NCM por palabras de su descripción';
  boton.setAttribute('aria-label', boton.title);
  boton.innerHTML = '<i class="bi bi-search"></i>';
  grupo.appendChild(boton);
  boton.addEventListener('click', () => {
    lupaEstado.input = input;
    lupaEstado.alElegir = alElegir;
    // Si en el campo hay palabras (no un código), arranca buscándolas
    const escrito = input.value.trim();
    if (escrito && !/^[\d.]+$/.test(escrito)) $('#ml-q').value = escrito;
    modalLupa().show();
  });
}

$('#m-lupa').addEventListener('shown.bs.modal', () => {
  $('#ml-q').focus();
  $('#ml-q').select();
  // Busca solo al abrir si hay palabras nuevas (o cambió el período)
  const clave = `${$('#ml-q').value.trim()}|${periodo()}`;
  if ($('#ml-q').value.trim() && clave !== lupaEstado.ultima) $('#f-lupa').requestSubmit();
});

// Marca las palabras buscadas en el texto, sin importar acentos ni mayúsculas
const baseLetra = (c) => c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function resaltar(texto, terminos) {
  const plano = [...texto].map(baseLetra).join('');
  const marcas = new Array(texto.length).fill(false);
  for (const t of terminos.map((x) => [...x].map(baseLetra).join(''))) {
    for (let i = plano.indexOf(t); i !== -1; i = plano.indexOf(t, i + 1)) marcas.fill(true, i, i + t.length);
  }
  let html = '';
  let abierto = false;
  [...texto].forEach((c, i) => {
    if (marcas[i] && !abierto) { html += '<mark>'; abierto = true; }
    if (!marcas[i] && abierto) { html += '</mark>'; abierto = false; }
    html += esc(c);
  });
  return abierto ? `${html}</mark>` : html;
}

$('#f-lupa').addEventListener('submit', async (e) => {
  e.preventDefault();
  const destino = $('#ml-resultado');
  const q = $('#ml-q').value.trim();
  if (!q) return;
  lupaEstado.ultima = `${q}|${periodo()}`;
  destino.innerHTML = '<p class="nota">Buscando…</p>';
  try {
    const r = await api('/ncm/buscar', { q, periodo: periodo(), solo_importadas: $('#ml-solo').checked ? '1' : '' });
    lupaEstado.resultados = r.resultados;
    if (!r.resultados.length) {
      destino.innerHTML = `<p class="mensaje">Ninguna NCM tiene ${r.incluir.length > 1 ? 'todas esas palabras' : 'esa palabra'} en su descripción${$('#ml-solo').checked ? ' y se importó en el período' : ''}.</p>`;
      return;
    }
    const enPeriodo = periodo() ? `en ${mes(periodo())}` : 'en todos los meses';
    const filas = r.resultados.map((n, i) => `<tr class="${n.items ? '' : 'text-secondary'}">
        <td class="codigo text-nowrap">${esc(n.ncm)}</td>
        <td><div title="${esc(n.descripcion)}">${resaltar(corto(n.descripcion, 220), r.incluir)}</div>
          ${n.contexto ? `<div class="small text-secondary" title="${esc(n.contexto)}">${resaltar(corto(n.contexto, 160), r.incluir)}</div>` : ''}</td>
        <td class="n">${n.items ? num(n.items) : '—'}</td>
        <td class="n">${n.items ? usd(n.fob_usd) : ''}</td>
        <td class="text-end"><button type="button" class="btn btn-sm btn-primary" data-usar="${i}">Usar</button></td></tr>`);
    destino.innerHTML = tabla([{ titulo: 'NCM' }, { titulo: 'Descripción' }, { titulo: `Ítems ${enPeriodo}`, n: true }, { titulo: 'FOB US$', n: true }, { titulo: '' }], filas)
      + `<p class="nota">${r.mas ? `Hay más de ${num(r.coincidencias)} posiciones con esas palabras: agregá otra para acotar. ` : `${num(r.coincidencias)} posiciones. `}`
      + 'Primero las que tienen las palabras en su propia descripción (no sólo en la de su partida o capítulo), y entre ellas las más importadas.</p>';
  } catch (err) {
    mensaje(destino, err.message, true);
  }
});

$('#ml-resultado').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-usar]');
  if (!b || !lupaEstado.input) return;
  lupaEstado.input.value = lupaEstado.resultados[Number(b.dataset.usar)].ncm;
  modalLupa().hide();
  if (lupaEstado.alElegir) lupaEstado.alElegir();
});
$('#ml-solo').addEventListener('change', () => { if ($('#ml-q').value.trim()) $('#f-lupa').requestSubmit(); });

agregarLupa($('#ncm'), () => $('#f-ncm').requestSubmit());
agregarLupa($('#desde'));
agregarLupa($('#hasta'));
agregarLupa($('#tr-ncm'), () => $('#f-tri').requestSubmit());
agregarLupa($('#tb-ncm'), () => $('#f-tablero').requestSubmit());

// ---------- usuarios (CRUD, sólo administradores) ----------
// Alta, lista, modificación (nombre, rol, clave, activo) y baja. La API sólo
// elimina usuarios que nunca ingresaron; a los demás los desactiva.
const fecha = (v) => (v ? new Date(v).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) : 'Nunca');
let listaUsuarios = [];
let listaEmpresas = [];   // sólo la carga el administrador general
const esGeneral = () => Boolean(usuarioActual && usuarioActual.rol === 'general');
const ROLES = {
  general: '<span class="badge text-bg-danger">Administrador general</span>',
  admin: '<span class="badge text-bg-primary">Administrador de empresa</span>',
  consulta: 'Consulta',
};
async function traerEmpresas() {
  if (esGeneral()) listaEmpresas = await enviar('GET', '/empresas');
  return listaEmpresas;
}

function avisoUsuarios(texto, tipo = 'success') {
  $('#u-mensaje').innerHTML = `<div class="alert alert-${tipo} alert-dismissible fade show py-2" role="alert">
    ${esc(texto)}<button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Cerrar"></button></div>`;
}

// Bloqueado por claves erróneas (db/11_limites.sql) se muestra antes que activo/inactivo
function estadoUsuario(u) {
  const base = u.activo ? '<span class="badge text-bg-success">Activo</span>' : '<span class="badge text-bg-secondary">Inactivo</span>';
  if (u.bloqueado) {
    return `<span class="badge text-bg-danger" title="Bloqueado el ${esc(fecha(u.bloqueado_en))}">Bloqueado</span>
      <div class="small text-secondary">${u.intentos_fallidos} claves erróneas</div>`;
  }
  if (u.intentos_fallidos > 0 && u.activo) {
    return `${base}<div class="small text-secondary">${u.intentos_fallidos} ${u.intentos_fallidos === 1 ? 'clave errónea' : 'claves erróneas'}${u.max_intentos ? ` de ${u.max_intentos}` : ''}</div>`;
  }
  return base;
}

// El administrador de empresa ve cuánto le queda del tope de su empresa
function topeUsuarios(general) {
  const tope = usuarioActual && usuarioActual.empresa_max_usuarios;
  if (general || !tope) return '';
  const activos = listaUsuarios.filter((u) => u.activo).length;
  return ` · ${activos} de ${tope} usuarios activos permitidos${activos >= tope ? ' (tope alcanzado: para sumar otro, desactivá uno)' : ''}`;
}

async function cargarUsuarios() {
  const destino = $('#r-usuarios');
  try {
    const general = esGeneral();
    [listaUsuarios] = await Promise.all([enviar('GET', '/auth/usuarios'), general ? traerEmpresas() : null]);
    const filas = listaUsuarios.map((u) => {
      const yo = usuarioActual && u.id === usuarioActual.id;
      return `<tr class="${u.activo ? '' : 'text-secondary'}">
        <td class="codigo">${esc(u.usuario)}${yo ? ' <span class="badge text-bg-secondary">vos</span>' : ''}</td>
        <td>${esc(u.nombre)}</td>
        ${general ? `<td>${esc(u.empresa_nombre || `n.º ${u.empresa}`)}${u.empresa_activa ? '' : ' <span class="badge text-bg-secondary">inactiva</span>'}</td>` : ''}
        <td>${ROLES[u.rol] || esc(u.rol)}</td>
        <td>${estadoUsuario(u)}</td>
        <td>${esc(fecha(u.ultimo_ingreso))}</td>
        <td class="text-end text-nowrap">
          ${u.rol === 'general' && !general ? '' : `<button type="button" class="btn btn-sm btn-outline-primary" data-accion="editar" data-id="${u.id}" title="Modificar"><i class="bi bi-pencil"></i> Modificar</button>`}
          ${u.bloqueado && !yo && !(u.rol === 'general' && !general) ? `<button type="button" class="btn btn-sm btn-outline-danger" data-accion="desbloquear" data-id="${u.id}"><i class="bi bi-unlock"></i> Desbloquear</button>` : ''}
          ${yo || (u.rol === 'general' && !general) ? '' : (u.activo
            ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-accion="desactivar" data-id="${u.id}">Desactivar</button>`
            : `<button type="button" class="btn btn-sm btn-outline-success" data-accion="activar" data-id="${u.id}">Activar</button>`)}
          ${yo || u.ultimo_ingreso ? '' : `<button type="button" class="btn btn-sm btn-outline-danger" data-accion="eliminar" data-id="${u.id}" title="Eliminar"><i class="bi bi-trash"></i> Eliminar</button>`}
        </td></tr>`;
    });
    destino.innerHTML = tabla([
      { titulo: 'Usuario' }, { titulo: 'Nombre' }, ...(general ? [{ titulo: 'Empresa' }] : []),
      { titulo: 'Rol' }, { titulo: 'Estado' }, { titulo: 'Último ingreso' }, { titulo: '' },
    ], filas) + `<p class="nota">${listaUsuarios.length} usuarios${general ? '' : ` de ${esc(usuarioActual?.empresa_nombre || 'tu empresa')}`}${topeUsuarios(general)}. Eliminar aparece sólo en los que nunca ingresaron.</p>`;
  } catch (err) {
    mensaje(destino, err.status === 403 ? 'Sólo los administradores pueden ver los usuarios.' : err.message, true);
  }
  cargarConexiones();
}

// ---------- conexiones activas (sesiones vigentes) ----------
let listaConexiones = [];
// "Chrome en Windows" a partir del User-Agent; lo justo para reconocer el equipo
function navegadorCorto(ua) {
  if (!ua) return '—';
  const nav = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Otro';
  const so = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS'
    : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return so ? `${nav} en ${so}` : nav;
}

async function cargarConexiones() {
  const destino = $('#r-conexiones');
  try {
    const general = esGeneral();
    const r = await enviar('GET', '/auth/sesiones');
    listaConexiones = r.sesiones;
    const filas = listaConexiones.map((s) => `<tr>
      <td class="codigo">${esc(s.usuario)}${s.propia ? ' <span class="badge text-bg-secondary">esta</span>' : ''}</td>
      <td>${esc(s.nombre)}</td>
      ${general ? `<td>${esc(s.empresa_nombre || `n.º ${s.empresa}`)}${s.cuenta ? '' : ' <span class="badge text-bg-light border">no cuenta</span>'}</td>` : ''}
      <td>${esc(fecha(s.desde))}</td>
      <td>${esc(fecha(s.ultima_actividad))}</td>
      <td class="small">${esc(navegadorCorto(s.navegador))}<div class="text-secondary codigo">${esc(s.ip || '')}</div></td>
      <td class="text-end">${s.propia ? '' : `<button type="button" class="btn btn-sm btn-outline-danger" data-id="${esc(s.id)}"><i class="bi bi-box-arrow-right"></i> Cerrar</button>`}</td>
    </tr>`);
    const tope = !general && usuarioActual && usuarioActual.empresa_max_conexiones;
    const enUso = listaConexiones.filter((s) => s.cuenta).length;
    destino.innerHTML = tabla([
      { titulo: 'Usuario' }, { titulo: 'Nombre' }, ...(general ? [{ titulo: 'Empresa' }] : []),
      { titulo: 'Desde' }, { titulo: 'Última actividad' }, { titulo: 'Equipo' }, { titulo: '' },
    ], filas) + `<p class="nota">${tope ? `${enUso} de ${tope} conexiones simultáneas en uso${enUso >= tope ? ' (no entra nadie más hasta que alguien salga)' : ''}.` : `${listaConexiones.length} conexiones.`}
      Si alguien cierra la página sin Salir, su conexión se libera sola a los ${r.minutos} minutos.${general ? ' Los administradores generales no cuentan para el límite de su empresa.' : ''}</p>`;
  } catch (err) {
    mensaje(destino, err.message, true);
  }
}

$('#c-actualizar').addEventListener('click', cargarConexiones);

$('#r-conexiones').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-id]');
  if (!b) return;
  const s = listaConexiones.find((x) => x.id === b.dataset.id);
  try {
    await enviar('DELETE', `/auth/sesiones/${b.dataset.id}`);
    avisoUsuarios(`Se cerró la conexión de ${s ? s.usuario : 'ese usuario'}: su página vuelve al ingreso y el lugar quedó libre.`);
  } catch (err) { avisoUsuarios(err.message, 'danger'); }
  cargarConexiones();
});

const modalUsuario = () => bootstrap.Modal.getOrCreateInstance($('#m-usuario'));
const modalConfirmar = () => bootstrap.Modal.getOrCreateInstance($('#m-confirmar'));

function claveAleatoria() {
  const letras = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const azar = crypto.getRandomValues(new Uint32Array(14));
  return [...azar].map((n) => letras[n % letras.length]).join('');
}

function abrirFormUsuario(u) {
  const f = $('#f-usuario');
  f.reset();
  f.querySelectorAll('.is-invalid').forEach((x) => x.classList.remove('is-invalid'));
  $('#mu-error').hidden = true;
  $('#mu-clave-error').hidden = true;
  $('#mu-id').value = u ? u.id : '';
  $('#mu-titulo').textContent = u ? `Modificar ${u.usuario}` : 'Nuevo usuario';
  $('#mu-usuario').value = u ? u.usuario : '';
  $('#mu-usuario').disabled = Boolean(u);
  $('#mu-nombre').value = u ? u.nombre : '';
  // Empresa y rol general: sólo los elige el administrador general. El de empresa
  // da de alta siempre en la suya (la API lo fuerza igual).
  const general = esGeneral();
  $('#mu-empresa-caja').hidden = !general;
  if (general) {
    $('#mu-empresa').innerHTML = listaEmpresas.map((e) =>
      `<option value="${e.id}">${esc(e.nombre)} (n.º ${e.id})${e.activa ? '' : ' — inactiva'}</option>`).join('');
    $('#mu-empresa').value = String(u ? u.empresa : (usuarioActual.empresa ?? 1));
  }
  $('#mu-rol').querySelector('option[value="general"]').hidden = !general;
  $('#mu-rol').value = u ? u.rol : 'consulta';
  $('#mu-clave-label').textContent = u ? 'Nueva clave (opcional)' : 'Clave';
  $('#mu-clave-ayuda').textContent = u
    ? 'Dejala vacía para no cambiarla. Si la cambiás: al menos 10 caracteres, y anotala antes de guardar.'
    : 'Al menos 10 caracteres. Anotala antes de guardar: después no se puede ver.';
  $('#mu-activo-caja').hidden = !u;
  $('#mu-activo').checked = u ? u.activo : true;
  const yo = u && usuarioActual && u.id === usuarioActual.id;
  $('#mu-activo').disabled = Boolean(yo);
  $('#mu-rol').disabled = Boolean(yo);
  $('#mu-empresa').disabled = Boolean(yo);
  // La clave propia se cambia con "Mi clave", que pide la actual y mantiene la sesión
  $('#mu-clave').disabled = Boolean(yo);
  $('#mu-generar').disabled = Boolean(yo);
  if (yo) $('#mu-clave-ayuda').textContent = 'Tu propia clave se cambia con el botón "Mi clave", arriba a la derecha.';
  if (u) {
    // Además del cambio, el usuario tiene que volver a ingresar: sus sesiones abiertas se cierran
    if (!yo) $('#mu-clave-ayuda').textContent += ' Si la cambiás, se cierran las sesiones abiertas de ese usuario.';
  }
  modalUsuario().show();
}

// Validación en el navegador; la API valida lo mismo (y los duplicados)
function validarFormUsuario(esAlta) {
  let ok = true;
  const marcar = (el, malo) => { el.classList.toggle('is-invalid', malo); if (malo) ok = false; };
  const usuario = $('#mu-usuario').value.trim().toLowerCase();
  if (esAlta) {
    const malo = !/^[a-z0-9._-]{3,40}$/.test(usuario);
    $('#mu-usuario-error').textContent = usuario ? 'Usuario inválido: de 3 a 40 caracteres, letras, números, punto, guion o guion bajo.' : 'El usuario es obligatorio.';
    marcar($('#mu-usuario'), malo);
  }
  marcar($('#mu-nombre'), !$('#mu-nombre').value.trim());
  const clave = $('#mu-clave').value;
  const claveMala = (esAlta && clave.length < 10) || (!esAlta && clave && clave.length < 10);
  $('#mu-clave-error').textContent = 'La clave tiene que tener al menos 10 caracteres.';
  $('#mu-clave-error').hidden = !claveMala;
  marcar($('#mu-clave'), claveMala);
  return ok;
}

$('#u-nuevo').addEventListener('click', () => abrirFormUsuario(null));
$('#mu-generar').addEventListener('click', () => { $('#mu-clave').value = claveAleatoria(); $('#mu-clave').select(); });

$('#f-usuario').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('#mu-id').value;
  if (!validarFormUsuario(!id)) return;
  const datos = { nombre: $('#mu-nombre').value.trim() };
  if (!$('#mu-rol').disabled) datos.rol = $('#mu-rol').value;
  if ($('#mu-clave').value) datos.clave = $('#mu-clave').value;
  if (esGeneral() && !$('#mu-empresa').disabled) datos.empresa = Number($('#mu-empresa').value);
  $('#mu-guardar').disabled = true;
  try {
    if (id) {
      if (!$('#mu-activo').disabled) datos.activo = $('#mu-activo').checked;
      const u = await enviar('PATCH', `/auth/usuarios/${id}`, datos);
      avisoUsuarios(`Se guardaron los cambios de ${u.usuario}.${datos.clave ? ' La clave nueva ya está vigente.' : ''}`);
    } else {
      datos.usuario = $('#mu-usuario').value.trim().toLowerCase();
      const u = await enviar('POST', '/auth/usuarios', datos);
      avisoUsuarios(`Se creó el usuario ${u.usuario}. Pasale la clave por un canal privado.`);
    }
    modalUsuario().hide();
    cargarUsuarios();
  } catch (err) {
    $('#mu-error').textContent = err.message;   // por ejemplo 409: "Ya existe el usuario ..."
    $('#mu-error').hidden = false;
  } finally {
    $('#mu-guardar').disabled = false;
  }
});

let idAEliminar = null;
$('#r-usuarios').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-accion]');
  if (!b) return;
  const u = listaUsuarios.find((x) => x.id === Number(b.dataset.id));
  if (!u) return;
  if (b.dataset.accion === 'editar') return abrirFormUsuario(u);
  if (b.dataset.accion === 'eliminar') {
    idAEliminar = u.id;
    $('#mc-texto').innerHTML = `¿Eliminar el usuario <strong>${esc(u.usuario)}</strong> (${esc(u.nombre)})? No se puede deshacer.`;
    return modalConfirmar().show();
  }
  if (b.dataset.accion === 'desbloquear') {
    try {
      await enviar('PATCH', `/auth/usuarios/${u.id}`, { desbloquear: true });
      avisoUsuarios(`${u.usuario} quedó desbloqueado: ya puede entrar con su clave. Si no la recuerda, asignale una nueva con Modificar.`);
      cargarUsuarios();
    } catch (err) { avisoUsuarios(err.message, 'danger'); }
    return;
  }
  // Activar o desactivar (activar puede chocar con el tope de usuarios: 409)
  try {
    const activo = b.dataset.accion === 'activar';
    await enviar('PATCH', `/auth/usuarios/${u.id}`, { activo });
    avisoUsuarios(`${u.usuario} quedó ${activo ? 'activo' : 'desactivado'}.`);
    cargarUsuarios();
  } catch (err) { avisoUsuarios(err.message, err.status === 409 ? 'warning' : 'danger'); }
});

$('#mc-aceptar').addEventListener('click', async () => {
  if (idAEliminar === null) return;
  try {
    const r = await enviar('DELETE', `/auth/usuarios/${idAEliminar}`);
    avisoUsuarios(`Se eliminó el usuario ${r.eliminado}.`);
  } catch (err) {
    avisoUsuarios(err.message, err.status === 409 ? 'warning' : 'danger');
  } finally {
    idAEliminar = null;
    modalConfirmar().hide();
    cargarUsuarios();
  }
});

// ---------- empresas (sólo administrador general) ----------
// Lista, alta, modificación y activar/desactivar. No se eliminan: una empresa
// desactivada deja a sus usuarios sin poder entrar, pero conserva su historial.
const modalEmpresa = () => bootstrap.Modal.getOrCreateInstance($('#m-empresa'));
const cuitLegible = (c) => (c && c.length === 11 ? `${c.slice(0, 2)}-${c.slice(2, 10)}-${c.slice(10)}` : (c || ''));

// Mismo control que la API: 11 dígitos y dígito verificador (pesos 5,4,3,2,7,6,5,4,3,2)
function cuitCorrecto(texto) {
  const d = String(texto).replace(/\D/g, '');
  if (d.length !== 11 || String(texto).replace(/[\d\s-]/g, '')) return false;
  const suma = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((t, p, i) => t + p * Number(d[i]), 0);
  let dv = 11 - (suma % 11);
  if (dv === 11) dv = 0;
  return dv !== 10 && dv === Number(d[10]);
}

function avisoEmpresas(texto, tipo = 'success') {
  $('#e-mensaje').innerHTML = `<div class="alert alert-${tipo} alert-dismissible fade show py-2" role="alert">
    ${esc(texto)}<button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Cerrar"></button></div>`;
}

async function cargarEmpresas() {
  const destino = $('#r-empresas');
  try {
    await traerEmpresas();
    const propia = usuarioActual && usuarioActual.empresa;
    const filas = listaEmpresas.map((e) => `<tr class="${e.activa ? '' : 'text-secondary'}">
      <td class="n codigo">${e.id}</td>
      <td>${esc(e.nombre)}${e.id === propia ? ' <span class="badge text-bg-secondary">la tuya</span>' : ''}</td>
      <td class="codigo">${esc(cuitLegible(e.cuit)) || '—'}</td>
      <td class="n">${num(e.usuarios_activos)}${e.max_usuarios ? ` <span class="small ${e.usuarios_activos >= e.max_usuarios ? 'text-danger fw-semibold' : 'text-secondary'}">/ ${num(e.max_usuarios)}</span>` : ''}${e.usuarios_bloqueados ? ` <span class="badge text-bg-danger">${e.usuarios_bloqueados} bloq.</span>` : ''}</td>
      <td class="n">${num(e.conexiones_en_uso)}${e.max_conexiones ? ` <span class="small ${e.conexiones_en_uso >= e.max_conexiones ? 'text-danger fw-semibold' : 'text-secondary'}">/ ${num(e.max_conexiones)}</span>` : ''}</td>
      <td class="small">${e.max_intentos ? `a los ${e.max_intentos} errores` : 'nunca'}</td>
      <td>${e.activa ? '<span class="badge text-bg-success">Activa</span>' : '<span class="badge text-bg-secondary">Inactiva</span>'}</td>
      <td class="text-end text-nowrap">
        <button type="button" class="btn btn-sm btn-outline-primary" data-accion="editar" data-id="${e.id}"><i class="bi bi-pencil"></i> Modificar</button>
        ${e.id === propia ? '' : (e.activa
          ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-accion="desactivar" data-id="${e.id}">Desactivar</button>`
          : `<button type="button" class="btn btn-sm btn-outline-success" data-accion="activar" data-id="${e.id}">Activar</button>`)}
      </td></tr>`);
    destino.innerHTML = tabla([
      { titulo: 'N.º', n: true }, { titulo: 'Nombre' }, { titulo: 'CUIT' }, { titulo: 'Usuarios activos / tope', n: true },
      { titulo: 'Conectados / máximo', n: true }, { titulo: 'Bloqueo' }, { titulo: 'Estado' }, { titulo: '' },
    ], filas) + `<p class="nota">${listaEmpresas.length} empresas. Bloqueo: cuántas claves erróneas seguidas bloquean a un usuario. Los administradores generales entran aunque su empresa esté desactivada.</p>`;
  } catch (err) {
    mensaje(destino, err.status === 403 ? 'Sólo el administrador general puede ver las empresas.' : err.message, true);
  }
}

function abrirFormEmpresa(e) {
  const f = $('#f-empresa');
  f.reset();
  f.querySelectorAll('.is-invalid').forEach((x) => x.classList.remove('is-invalid'));
  $('#me-error').hidden = true;
  $('#me-editando').value = e ? e.id : '';
  $('#me-titulo').textContent = e ? `Modificar ${e.nombre}` : 'Nueva empresa';
  $('#me-id').value = e ? e.id : '';
  $('#me-id').disabled = Boolean(e);
  $('#me-id-ayuda').hidden = Boolean(e);
  $('#me-nombre').value = e ? e.nombre : '';
  $('#me-cuit').value = e ? cuitLegible(e.cuit) : '';
  $('#me-max-usuarios').value = e && e.max_usuarios ? e.max_usuarios : '';
  $('#me-max-intentos').value = e ? (e.max_intentos ?? '') : 5;
  $('#me-max-conexiones').value = e && e.max_conexiones ? e.max_conexiones : '';
  modalEmpresa().show();
}

$('#e-nueva').addEventListener('click', () => abrirFormEmpresa(null));

$('#f-empresa').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const editando = $('#me-editando').value;
  const id = $('#me-id').value.trim();
  const nombre = $('#me-nombre').value.trim();
  const cuit = $('#me-cuit').value.trim();
  let ok = true;
  const marcar = (el, malo) => { el.classList.toggle('is-invalid', malo); if (malo) ok = false; };
  if (!editando) marcar($('#me-id'), Boolean(id) && !/^[1-9]\d{0,9}$/.test(id));
  marcar($('#me-nombre'), !nombre);
  marcar($('#me-cuit'), Boolean(cuit) && !cuitCorrecto(cuit));
  const maxUsuarios = $('#me-max-usuarios').value.trim();
  const maxIntentos = $('#me-max-intentos').value.trim();
  const maxConexiones = $('#me-max-conexiones').value.trim();
  marcar($('#me-max-usuarios'), Boolean(maxUsuarios) && !/^[1-9]\d{0,5}$/.test(maxUsuarios));
  marcar($('#me-max-intentos'), Boolean(maxIntentos) && !(/^\d{1,2}$/.test(maxIntentos) && +maxIntentos >= 1 && +maxIntentos <= 50));
  const conexionesMal = Boolean(maxConexiones) && !/^[1-9]\d{0,5}$/.test(maxConexiones);
  const superaTope = !conexionesMal && maxConexiones && maxUsuarios && +maxConexiones > +maxUsuarios;
  $('#me-max-conexiones-error').textContent = superaTope
    ? 'No puede superar el tope de usuarios activos.' : 'Un número entero mayor que cero.';
  marcar($('#me-max-conexiones'), conexionesMal || Boolean(superaTope));
  if (!ok) return;
  const datos = {
    nombre, cuit: cuit.replace(/\D/g, ''),
    max_usuarios: maxUsuarios ? Number(maxUsuarios) : null,
    max_intentos: maxIntentos ? Number(maxIntentos) : null,
    max_conexiones: maxConexiones ? Number(maxConexiones) : null,
  };
  $('#me-guardar').disabled = true;
  try {
    if (editando) {
      const r = await enviar('PATCH', `/empresas/${editando}`, datos);
      avisoEmpresas(`Se guardaron los cambios de ${r.nombre}.`);
    } else {
      if (id) datos.id = Number(id);
      const r = await enviar('POST', '/empresas', datos);
      avisoEmpresas(`Se creó la empresa ${r.nombre} (n.º ${r.id}). Ya podés darle usuarios en la pestaña Usuarios.`);
    }
    modalEmpresa().hide();
    cargarEmpresas();
  } catch (err) {
    $('#me-error').textContent = err.message;   // 409: número o CUIT repetido
    $('#me-error').hidden = false;
  } finally {
    $('#me-guardar').disabled = false;
  }
});

$('#r-empresas').addEventListener('click', async (ev) => {
  const b = ev.target.closest('button[data-accion]');
  if (!b) return;
  const e = listaEmpresas.find((x) => x.id === Number(b.dataset.id));
  if (!e) return;
  if (b.dataset.accion === 'editar') return abrirFormEmpresa(e);
  try {
    const activa = b.dataset.accion === 'activar';
    await enviar('PATCH', `/empresas/${e.id}`, { activa });
    avisoEmpresas(activa
      ? `${e.nombre} quedó activa: sus usuarios ya pueden entrar.`
      : `${e.nombre} quedó desactivada: sus usuarios no pueden entrar y sus sesiones abiertas se cerraron.`, activa ? 'success' : 'warning');
    cargarEmpresas();
  } catch (err) { avisoEmpresas(err.message, 'danger'); }
});

// ---------- actividad (auditoría, sólo administradores) ----------
// Muestra la tabla auditoria: un resumen por usuario y el detalle de cada
// pedido, del más reciente al más viejo, de a 100 ("Ver más" trae los siguientes).
const ACCIONES = {
  consulta: { texto: 'Consulta', clase: 'text-bg-light border' },
  login: { texto: 'Ingreso', clase: 'text-bg-success' },
  login_fallido: { texto: 'Ingreso fallido', clase: 'text-bg-warning' },
  login_bloqueado: { texto: 'Ingreso bloqueado', clase: 'text-bg-danger' },
  login_sin_lugar: { texto: 'Sin conexiones libres', clase: 'text-bg-warning' },
  salida: { texto: 'Salida', clase: 'text-bg-secondary' },
  cerrar_sesion: { texto: 'Cierre de conexión', clase: 'text-bg-primary' },
  cambio_clave: { texto: 'Cambio de clave', clase: 'text-bg-info' },
  alta_usuario: { texto: 'Alta de usuario', clase: 'text-bg-primary' },
  modif_usuario: { texto: 'Cambio de usuario', clase: 'text-bg-primary' },
  baja_usuario: { texto: 'Baja de usuario', clase: 'text-bg-primary' },
  alta_empresa: { texto: 'Alta de empresa', clase: 'text-bg-primary' },
  modif_empresa: { texto: 'Cambio de empresa', clase: 'text-bg-primary' },
  sql_libre: { texto: 'SQL libre', clase: 'text-bg-dark' },
  ver_auditoria: { texto: 'Ver actividad', clase: 'text-bg-secondary' },
  borrar_periodo: { texto: 'Borrar período', clase: 'text-bg-danger' },
  otra: { texto: 'Otra', clase: 'text-bg-secondary' },
};
const actEstado = { preparada: false, filtros: {}, filas: [], hayMas: false };

// "2026-10-31 13:05:48" -> "31/10/26 13:05:48" (la API ya la da en hora de Argentina)
const fechaHora = (v) => (v ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(2, 4)} ${v.slice(11, 19)}` : '');
const hoy = (diasAtras = 0) => new Date(Date.now() - diasAtras * 864e5).toLocaleDateString('sv-SE');

// Códigos NCM con puntos, como en el resto de la página: 701328 -> 7013.28,
// 76151000 -> 7615.10.00. La API guarda lo que se escribió (con o sin puntos).
function ncmLegible(c) {
  const d = String(c || '').replace(/\D/g, '');
  if (![2, 4, 6, 8].includes(d.length) || d.length !== String(c).replace(/\./g, '').length) return c;
  return [d.slice(0, 4), d.slice(4, 6), d.slice(6, 8)].filter(Boolean).join('.');
}

// Qué pantalla o acción corresponde a cada ruta de la API
function queHizo(f) {
  const r = f.ruta;
  let m;
  if ((m = r.match(/^\/impo\/despachos\/(.+)$/))) return `Despacho ${m[1]}`;
  if ((m = r.match(/^\/impo\/ncm\/([^/]+)\/precios$/))) return `Precios de ${ncmLegible(decodeURIComponent(m[1]))}`;
  if ((m = r.match(/^\/impo\/ncm\/([^/]+)\/valores-bajos$/))) return `Valores bajos de ${ncmLegible(decodeURIComponent(m[1]))}`;
  if ((m = r.match(/^\/impo\/importadores\/(\d+)\/despachos$/))) return `Despachos de un importador (n.º ${m[1]})`;
  if ((m = r.match(/^\/consultas\/([^/]+)$/)) && f.accion === 'consulta') return `Consulta guardada ${m[1]}`;
  if ((m = r.match(/^\/periodos\/(\d+)\/borrar$/))) return `Borrar ${mes(m[1])}`;
  const fijas = {
    '/impo/tablero': 'Tablero', '/impo/despachos': 'Lista de despachos', '/impo/subpartidas': 'Subpartidas',
    '/impo/importadores': 'Búsqueda de importadores', '/impo/importadores/ranking': 'Grilla de importadores',
    '/impo/triangulaciones': 'Triangulaciones', '/impo/matriz': 'Matriz', '/impo/cotizaciones': 'Cotizaciones',
    '/auth/usuarios': 'Lista de usuarios', '/empresas': 'Lista de empresas', '/auditoria': 'Actividad', '/auditoria/resumen': 'Resumen de actividad',
    '/consultas': 'Consultas guardadas', '/periodos': 'Períodos cargados', '/periodos/trabajo': 'Avance del borrado',
  };
  if (f.accion === 'consulta' || f.accion === 'ver_auditoria') return fijas[r] || `${f.metodo} ${r}`;
  return '';   // en ingresos, cambios de usuarios y SQL libre alcanza con la acción y el detalle
}

// En el detalle también: ncm=701328 -> ncm=7013.28 (y el rango de Subpartidas,
// que llega como desde/hasta; en otras rutas desde/hasta son períodos o filas)
function detalleLegible(f) {
  const claves = f.ruta === '/impo/subpartidas' ? 'ncm|desde|hasta' : 'ncm';
  return (f.detalle || '').replace(new RegExp(`\\b(${claves})=([\\d.]+)`, 'g'), (_, k, v) => `${k}=${ncmLegible(v)}`);
}

function filtrosActividad() {
  return {
    empresa: esGeneral() ? $('#ac-empresa').value : '',
    usuario: $('#ac-usuario').value,
    accion: $('#ac-accion').value,
    desde: $('#ac-desde').value,
    hasta: $('#ac-hasta').value,
    errores: $('#ac-errores').checked ? '1' : '',
  };
}

async function abrirActividad() {
  if (!actEstado.preparada) {
    actEstado.preparada = true;
    $('#ac-accion').innerHTML = '<option value="">Todas</option>'
      + Object.entries(ACCIONES).map(([k, a]) => `<option value="${k}">${a.texto}</option>`).join('');
    $('#ac-desde').value = hoy(6);
    $('#ac-hasta').value = hoy();
    $('#ac-empresa-caja').hidden = !esGeneral();
    if (esGeneral()) {
      try {
        const empresas = listaEmpresas.length ? listaEmpresas : await traerEmpresas();
        $('#ac-empresa').innerHTML = '<option value="">Todas</option>'
          + empresas.map((e) => `<option value="${e.id}">${esc(e.nombre)}</option>`).join('');
      } catch { /* sin la lista se ve igual la actividad de todas */ }
    }
    try {
      const lista = listaUsuarios.length ? listaUsuarios : await enviar('GET', '/auth/usuarios');
      $('#ac-usuario').innerHTML = '<option value="">Todos</option>'
        + lista.map((u) => `<option value="${esc(u.usuario)}">${esc(u.usuario)} · ${esc(u.nombre)}</option>`).join('');
    } catch { /* sin la lista se puede filtrar igual desde el resumen */ }
  }
  buscarActividad();
}

async function buscarActividad() {
  const destino = $('#r-actividad');
  actEstado.filtros = filtrosActividad();
  destino.innerHTML = '<p class="text-secondary">Buscando…</p>';
  try {
    const sinVacios = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));
    const qs = (o) => new URLSearchParams(sinVacios(o)).toString();
    const [resumen, pagina] = await Promise.all([
      enviar('GET', `/auditoria/resumen?${qs({ ...actEstado.filtros, accion: '', errores: '' })}`),
      enviar('GET', `/auditoria?${qs({ ...actEstado.filtros, limite: 100 })}`),
    ]);
    actEstado.filas = pagina.filas;
    actEstado.hayMas = pagina.hay_mas;
    dibujarResumenActividad(resumen);
    dibujarActividad();
  } catch (err) {
    $('#r-actividad-resumen').innerHTML = '';
    mensaje(destino, err.status === 403 ? 'Sólo los administradores pueden ver la actividad.' : err.message, true);
  }
}

function dibujarResumenActividad(resumen) {
  const destino = $('#r-actividad-resumen');
  if (!resumen.length) { destino.innerHTML = ''; return; }
  const filas = resumen.map((r) => `<tr>
    <td><a href="#" class="codigo ac-usuario" data-usuario="${esc(r.usuario)}">${esc(r.usuario)}</a></td>
    <td class="n">${num(r.ingresos)}</td>
    <td class="n">${num(r.consultas)}</td>
    <td class="n">${r.ingresos_fallidos ? `<span class="text-danger fw-semibold">${num(r.ingresos_fallidos)}</span>` : 0}</td>
    <td class="n">${num(r.cambios_usuarios)}</td>
    <td class="n">${num(r.sql_libre)}</td>
    <td class="n">${num(r.errores)}</td>
    <td>${esc(fechaHora(r.ultima))}</td></tr>`);
  destino.innerHTML = '<h3 class="h6 fw-bold">Resumen por usuario</h3>' + tabla([
    { titulo: 'Usuario' }, { titulo: 'Ingresos', n: true }, { titulo: 'Consultas', n: true },
    { titulo: 'Ingresos fallidos', n: true }, { titulo: 'Cambios de usuarios', n: true }, { titulo: 'SQL libre', n: true },
    { titulo: 'Errores', n: true }, { titulo: 'Última actividad' },
  ], filas) + '<p class="nota small text-secondary">Un clic en el usuario muestra sólo su actividad.</p>';
}

function filaActividad(f) {
  const a = ACCIONES[f.accion] || ACCIONES.otra;
  const que = queHizo(f);
  const detalle = detalleLegible(f);
  const resultado = f.estado < 400
    ? `<span class="text-success">OK</span>${f.filas !== null && f.filas !== undefined ? ` · ${num(f.filas)} filas` : ''}`
    : `<span class="badge text-bg-danger">${f.estado}</span>`;
  return `<tr class="${f.estado >= 400 ? 'table-warning' : ''}">
    <td class="text-nowrap">${esc(fechaHora(f.fecha))}</td>
    <td class="codigo">${esc(f.usuario || '—')}</td>
    ${esGeneral() ? `<td class="small">${esc(f.empresa_nombre || (f.empresa ? `n.º ${f.empresa}` : '—'))}</td>` : ''}
    <td><span class="badge ${a.clase}">${a.texto}</span></td>
    <td>${que ? `<strong>${esc(que)}</strong>${detalle ? '<br>' : ''}` : ''}<span class="small text-secondary" title="${esc(detalle)}">${esc(corto(detalle, 160))}</span></td>
    <td class="text-nowrap">${resultado}</td>
    <td class="n">${num(f.duracion_ms)} ms</td>
    <td class="codigo small">${esc(f.ip || '')}</td></tr>`;
}

function dibujarActividad() {
  const destino = $('#r-actividad');
  if (!actEstado.filas.length) { mensaje(destino, 'No hay actividad con esos filtros.'); return; }
  const acciones = `
    <div class="d-flex justify-content-between align-items-center mb-2">
      <h3 class="h6 fw-bold mb-0">Detalle (${num(actEstado.filas.length)}${actEstado.hayMas ? ' más recientes' : ''})</h3>
      <button type="button" id="b-actividad-excel" class="btn btn-sm btn-outline-secondary">Exportar (CSV)</button>
    </div>`;
  destino.innerHTML = acciones + tabla([
    { titulo: 'Fecha y hora' }, { titulo: 'Usuario' }, ...(esGeneral() ? [{ titulo: 'Empresa' }] : []),
    { titulo: 'Acción' }, { titulo: 'Qué hizo' },
    { titulo: 'Resultado' }, { titulo: 'Duración', n: true }, { titulo: 'IP' },
  ], actEstado.filas.map(filaActividad))
    + (actEstado.hayMas ? '<button type="button" id="b-actividad-mas" class="btn btn-outline-primary btn-sm mt-2">Ver más</button>' : '');
}

async function masActividad() {
  const ultimo = actEstado.filas[actEstado.filas.length - 1];
  const sinVacios = Object.fromEntries(Object.entries({ ...actEstado.filtros, limite: 100, antes: ultimo.id }).filter(([, v]) => v));
  try {
    const pagina = await enviar('GET', `/auditoria?${new URLSearchParams(sinVacios)}`);
    actEstado.filas.push(...pagina.filas);
    actEstado.hayMas = pagina.hay_mas;
    dibujarActividad();
  } catch (err) { mensaje($('#r-actividad'), err.message, true); }
}

function exportarActividad() {
  const f = actEstado.filtros;
  const lineas = [
    ['Actividad de los usuarios'],
    [`Desde: ${f.desde || 'inicio'} · Hasta: ${f.hasta || 'hoy'}${f.usuario ? ` · Usuario: ${f.usuario}` : ''}${f.accion ? ` · Acción: ${ACCIONES[f.accion].texto}` : ''}${f.errores ? ' · Sólo errores' : ''}`],
    [],
    ['Fecha y hora', 'Usuario', 'Empresa', 'Acción', 'Qué hizo', 'Detalle', 'Código HTTP', 'Filas', 'Duración (ms)', 'IP'],
    ...actEstado.filas.map((x) => [fechaHora(x.fecha), x.usuario || '', x.empresa_nombre || x.empresa || '', (ACCIONES[x.accion] || ACCIONES.otra).texto,
      queHizo(x), detalleLegible(x), x.estado, x.filas ?? '', x.duracion_ms, x.ip || '']),
  ];
  const csv = '﻿' + lineas.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const enlace = document.createElement('a');
  enlace.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  enlace.download = `Actividad_${f.desde || 'inicio'}_${f.hasta || 'hoy'}.csv`;
  enlace.click();
  URL.revokeObjectURL(enlace.href);
}

$('#f-actividad').addEventListener('submit', (e) => { e.preventDefault(); buscarActividad(); });
$('#b-limpiar-actividad').addEventListener('click', () => {
  $('#ac-empresa').value = '';
  $('#ac-usuario').value = '';
  $('#ac-accion').value = '';
  $('#ac-desde').value = hoy(6);
  $('#ac-hasta').value = hoy();
  $('#ac-errores').checked = false;
  buscarActividad();
});
$('#r-actividad-resumen').addEventListener('click', (e) => {
  const a = e.target.closest('.ac-usuario');
  if (!a) return;
  e.preventDefault();
  const sel = $('#ac-usuario');
  // Un usuario eliminado o un nombre escrito en un login fallido no está en la lista: se agrega
  if (![...sel.options].some((o) => o.value === a.dataset.usuario)) sel.add(new Option(a.dataset.usuario, a.dataset.usuario));
  sel.value = a.dataset.usuario;
  buscarActividad();
});
$('#r-actividad').addEventListener('click', (e) => {
  if (e.target.id === 'b-actividad-mas') masActividad();
  if (e.target.id === 'b-actividad-excel') exportarActividad();
});

// ---------- cambiar mi clave (cualquier usuario con sesión) ----------
// La API pide la clave actual, cierra las demás sesiones del usuario y
// devuelve un token nuevo para seguir conectado en esta.
const modalClave = () => bootstrap.Modal.getOrCreateInstance($('#m-clave'));

function abrirCambioClave() {
  const f = $('#f-clave');
  f.reset();
  f.querySelectorAll('.is-invalid').forEach((x) => x.classList.remove('is-invalid'));
  ['#mk-actual', '#mk-nueva', '#mk-repetir'].forEach((s) => { $(s).type = 'password'; });
  $('#mk-usuario').value = usuarioActual ? usuarioActual.usuario : '';   // para el gestor de claves del navegador
  $('#mk-error').hidden = true;
  modalClave().show();
}

$('#m-clave').addEventListener('shown.bs.modal', () => $('#mk-actual').focus());
$('#mk-ver').addEventListener('change', (e) => {
  ['#mk-actual', '#mk-nueva', '#mk-repetir'].forEach((s) => { $(s).type = e.target.checked ? 'text' : 'password'; });
});

$('#f-clave').addEventListener('submit', async (e) => {
  e.preventDefault();
  const actual = $('#mk-actual').value;
  const nueva = $('#mk-nueva').value;
  let ok = true;
  const marcar = (el, malo) => { el.classList.toggle('is-invalid', malo); if (malo) ok = false; };
  marcar($('#mk-actual'), !actual);
  $('#mk-nueva-error').textContent = nueva.length < 10
    ? 'La clave nueva tiene que tener al menos 10 caracteres.'
    : 'La clave nueva tiene que ser distinta de la actual.';
  marcar($('#mk-nueva'), nueva.length < 10 || nueva === actual);
  marcar($('#mk-repetir'), $('#mk-repetir').value !== nueva);
  if (!ok) return;

  $('#mk-guardar').disabled = true;
  $('#mk-error').hidden = true;
  try {
    // Sin reintento: un 401 acá no se arregla pidiendo login en medio del formulario
    const r = await enviar('POST', '/auth/clave', { actual, nueva }, false);
    tokenEnMemoria = r.token;
    guardarToken(r.token);
    modalClave().hide();
    const aviso = document.createElement('div');
    aviso.className = 'alert alert-success alert-dismissible fade show position-fixed top-0 end-0 m-3 shadow';
    aviso.style.zIndex = 2000;
    aviso.innerHTML = 'Tu clave se cambió. Usala la próxima vez que ingreses. <button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Cerrar"></button>';
    document.body.append(aviso);
    setTimeout(() => aviso.remove(), 8000);
  } catch (err) {
    $('#mk-error').textContent = err.status === 401 ? 'Tu sesión venció: salí y volvé a ingresar para cambiar la clave.' : err.message;
    $('#mk-error').hidden = false;
  } finally {
    $('#mk-guardar').disabled = false;
  }
});


// ---------- períodos (sólo administradores) ----------
// Lista los meses cargados con sus cantidades y permite borrar un mes completo o
// sólo su liquidación. La API borra en segundo plano: la página consulta el avance
// cada 2 segundos hasta que termina.
const ALCANCE_BORRADO = {
  liq: { titulo: 'Borrar la liquidación', boton: 'Borrar la liquidación', tablas: 'la liquidación (tributos de cada ítem)' },
  todo: { titulo: 'Borrar el período completo', boton: 'Borrar el período', tablas: 'liquidación, ítems y carátulas' },
};
const peEstado = { filas: [], borrar: null, consulta: null };

function avisoPeriodos(texto, tipo = 'success') {
  $('#pe-mensaje').innerHTML = `<div class="alert alert-${tipo} alert-dismissible fade show py-2" role="alert">
    ${esc(texto)}<button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Cerrar"></button></div>`;
}

async function cargarPeriodosAdmin() {
  const destino = $('#r-periodos');
  destino.innerHTML = '<p class="nota">Contando las filas de cada mes…</p>';
  try {
    const r = await enviar('GET', '/periodos');
    peEstado.filas = r.periodos;
    dibujarPeriodosAdmin(r.trabajo);
    if (r.trabajo && r.trabajo.estado === 'en_curso') seguirBorrado();
  } catch (err) {
    mensaje(destino, err.status === 403 ? 'Sólo los administradores pueden administrar los períodos.' : err.message, true);
  }
}

function dibujarPeriodosAdmin(trabajo) {
  const ocupado = Boolean(trabajo && trabajo.estado === 'en_curso');
  const filas = peEstado.filas.map((p) => `<tr>
      <td>${mes(p.periodo)} <span class="codigo">${p.periodo}</span></td>
      <td class="n">${num(p.caratulas)}</td>
      <td class="n">${num(p.items)}</td>
      <td class="n">${p.liquidacion ? num(p.liquidacion) : '<span class="badge text-bg-secondary">Sin liquidación</span>'}</td>
      <td class="text-end text-nowrap">
        <button type="button" class="btn btn-sm btn-outline-danger" data-alcance="liq" data-periodo="${p.periodo}" ${ocupado || !p.liquidacion ? 'disabled' : ''}>Borrar liquidación</button>
        <button type="button" class="btn btn-sm btn-danger" data-alcance="todo" data-periodo="${p.periodo}" ${ocupado ? 'disabled' : ''}><i class="bi bi-trash"></i> Borrar período</button>
      </td></tr>`);
  $('#r-periodos').innerHTML = peEstado.filas.length
    ? tabla([{ titulo: 'Período' }, { titulo: 'Despachos', n: true }, { titulo: 'Ítems', n: true }, { titulo: 'Líneas de liquidación', n: true }, { titulo: '' }], filas)
      + `<p class="nota">${peEstado.filas.length} períodos. Un borrado no se puede deshacer: el mes se recupera volviendo a cargarlo desde el archivo de ARCA.</p>`
    : '<p class="mensaje">No hay períodos cargados.</p>';
}

const modalBorrar = () => bootstrap.Modal.getOrCreateInstance($('#m-borrar'));

$('#r-periodos').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-alcance]');
  if (!b) return;
  const p = peEstado.filas.find((x) => String(x.periodo) === b.dataset.periodo);
  const a = ALCANCE_BORRADO[b.dataset.alcance];
  peEstado.borrar = { periodo: p.periodo, alcance: b.dataset.alcance };
  $('#mb-titulo').textContent = `${a.titulo} de ${mes(p.periodo)}`;
  const cuanto = b.dataset.alcance === 'liq'
    ? `${num(p.liquidacion)} líneas de liquidación`
    : `${num(p.caratulas)} despachos, ${num(p.items)} ítems y ${num(p.liquidacion)} líneas de liquidación`;
  $('#mb-texto').innerHTML = `Se van a borrar ${esc(a.tablas)} de <strong>${mes(p.periodo)}</strong>: ${cuanto}.
    ${b.dataset.alcance === 'liq' ? 'El mes sigue en todas las consultas; en el detalle de cada despacho no van a figurar los tributos.' : 'El mes deja de aparecer en todas las consultas.'}
    <strong>No se puede deshacer.</strong>`;
  $('#mb-periodo').textContent = p.periodo;
  $('#mb-usuario').value = usuarioActual ? usuarioActual.usuario : '';
  $('#mb-confirmacion').value = '';
  $('#mb-clave').value = '';
  $('#mb-error').hidden = true;
  $('#mb-aceptar').textContent = a.boton;
  $('#mb-aceptar').disabled = true;
  modalBorrar().show();
});

// El botón se habilita recién con el período bien escrito y una clave
const controlarBorrar = () => {
  $('#mb-aceptar').disabled = !peEstado.borrar
    || $('#mb-confirmacion').value.trim() !== String(peEstado.borrar.periodo) || !$('#mb-clave').value;
};
$('#mb-confirmacion').addEventListener('input', controlarBorrar);
$('#mb-clave').addEventListener('input', controlarBorrar);
$('#m-borrar').addEventListener('shown.bs.modal', () => $('#mb-confirmacion').focus());

$('#f-borrar').addEventListener('submit', async (e) => {
  e.preventDefault();
  if ($('#mb-aceptar').disabled || !peEstado.borrar) return;
  const { periodo: p, alcance } = peEstado.borrar;
  $('#mb-aceptar').disabled = true;
  try {
    const r = await enviar('POST', `/periodos/${p}/borrar`, { alcance, confirmacion: $('#mb-confirmacion').value.trim(), clave: $('#mb-clave').value });
    modalBorrar().hide();
    $('#pe-mensaje').innerHTML = '';
    dibujarPeriodosAdmin(r.trabajo);
    seguirBorrado();
  } catch (err) {
    $('#mb-error').textContent = err.message;
    $('#mb-error').hidden = false;
    controlarBorrar();
  } finally {
    $('#mb-clave').value = '';
  }
});

const NOMBRE_TABLA = { liq: 'liquidación', item: 'ítems', caratula: 'carátulas' };

function dibujarTrabajo(t) {
  if (!t || t.estado !== 'en_curso') { $('#pe-trabajo').innerHTML = ''; return; }
  const hechas = Object.entries(t.borradas).map(([tabla, n]) => `${NOMBRE_TABLA[tabla]}: ${num(n)}`).join(' · ');
  $('#pe-trabajo').innerHTML = `<div class="alert alert-warning py-2 d-flex align-items-center gap-2" role="status">
    <span class="spinner-border spinner-border-sm" aria-hidden="true"></span>
    <span>Borrando ${t.alcance === 'liq' ? 'la liquidación' : 'el período'} ${mes(t.periodo)}, tabla ${NOMBRE_TABLA[t.tabla] || '…'}. Filas borradas: ${hechas}.
    Puede tardar varios minutos; se puede seguir usando el sistema.</span></div>`;
}

function seguirBorrado() {
  clearTimeout(peEstado.consulta);
  const paso = async () => {
    let t;
    try { ({ trabajo: t } = await enviar('GET', '/periodos/trabajo')); } catch { peEstado.consulta = setTimeout(paso, 5000); return; }
    dibujarTrabajo(t);
    if (t && t.estado === 'en_curso') { peEstado.consulta = setTimeout(paso, 2000); return; }
    if (t && t.estado === 'terminado') {
      const total = Object.values(t.borradas).reduce((a, b) => a + b, 0);
      avisoPeriodos(`Se borró ${t.alcance === 'liq' ? 'la liquidación de' : 'el período'} ${mes(t.periodo)}: ${num(total)} filas.`);
    } else if (t && t.estado === 'error') {
      avisoPeriodos(`El borrado de ${mes(t.periodo)} se cortó: ${t.error}. Lo ya borrado quedó borrado; volver a pedirlo termina lo que falta.`, 'danger');
    }
    // Los resúmenes de las otras pestañas ya no valen: se recalculan al volver a abrirlas
    matrizEstado.cargada = false;
    tbEstado.periodo = undefined;
    impEstado.cargada = false;
    listaEstado.cargada = false;
    cargarPeriodos();
    cargarPeriodosAdmin();
  };
  peEstado.consulta = setTimeout(paso, 1000);
}

