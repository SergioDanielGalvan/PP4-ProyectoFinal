# Decisiones de diseño y sus porqué

Registro de las decisiones del proyecto de estadísticas de importación, con el
dato o la prueba que llevó a cada una. Aplica a los dos modelos: el de Access
(`Estadisticas.mdb`, para diseñar y probar con muestras) y el de MySQL (para el
volumen real y la API).

## 1. El archivo de ARCA no es el que describe su página

La página de ARCA lista 16 columnas, pero el `.LST` real trae otras 16.
Se verificó con la muestra de 202608 (497 líneas, 66 destinaciones).

| Col. | Según ARCA | En el archivo real | Cómo se comprobó |
|---|---|---|---|
| 4 | Fecha de oficialización | Periodo AAAAMM | Todas las líneas traen `202608` |
| 9 | FOB/CIF unitario | FOB **total del ítem**, en USD | 225 u × 29,10 = 6.547,39 |
| 10 | FOB/CIF total | FOB de la **destinación**, en la divisa de la factura | En facturas en francos suizos, ítems en USD / total = 1,2332 (tipo de cambio) |
| 11 | País de origen | Divisa | `060` = EURO en el KIT |
| 12 | País de procedencia | País de origen | Varía dentro de una destinación en 5 casos |
| 13 | Posición declarada | País de procedencia | Nunca varía dentro de una destinación |
| 14 | Posición NCM | Posición NCM (8 dígitos) | `7306.90.90` |
| 15-16 | Concepto y monto en USD | Igual | |

**Consecuencias:** no hay fecha de oficialización (se guarda `Periodo`), no hay
posición SIM completa (sólo la subpartida NCM de 10 caracteres), y `FobTotalDivisas`
sólo se interpreta junto con `DivisaFOB`.

### Regla de control del FOB

Cuando `DivisaFOB = 'DOL'`: **Σ Item.FobTotalDolares = Caratula.FobTotalDivisas**.
Con la muestra de 202608 cuadra al centavo en 44 de las 50 destinaciones en
dólares con todos sus ítems (las 6 restantes tienen ítems finales que no
vinieron). Multiplicar por la cantidad no cuadra en ninguna (0 de 50), lo que
confirma que la columna 9 es el total del ítem y no el unitario. En otras
divisas, Σ FobTotalDolares / FobTotalDivisas es el tipo de cambio implícito.

## 2. Formato físico del archivo

Es un listado de mainframe: empieza con un salto de página (`\f`), trae
encabezado y línea de guiones (que pueden repetirse por página), termina en
CRLF y cada línea se rellena con espacios hasta ~700 caracteres.

**Por eso** los archivos pesan 5 a 10 GB aunque los datos útiles son mucho
menos. La carga (`carga/cargar-mes.js`) lee el `.lst` directamente del ZIP,
recorta cada campo en Node y descarta toda línea cuya aduana no sea de 3
dígitos (en vez de saltear un número fijo de líneas), así a MySQL sólo llegan
los datos. El ZIP del mes trae `impo_AAAAMM.lst`, `expo_agregado_AAAAMM.lst`
y `total_expo_agregado_AAAAMM.lst`; por ahora sólo se procesa el de
importación.

## 3. Tres tablas: Caratula, Item, Liq

Cada línea del archivo es ítem × concepto, y repite los datos de la destinación
y del ítem. Se separan en tres niveles para no repetirlos.

| Nivel | Qué guarda | Por qué ahí |
|---|---|---|
| `Caratula` | Aduana, importador, procedencia, vía, divisa, FOB total | Es único por destinación (validación b: 0 variantes) |
| `Item` | NCM, origen, unidad, cantidad, FOB USD | Único por destinación e ítem (validación d: 0 variantes) |
| `Liq` | Concepto (`Codigo` de TASAS) y monto | Varias líneas por ítem |

## 4. Montos en cero, ítems completos y procedencia

- Las líneas de liquidación con monto cero **no vienen** en el archivo (por
  ejemplo, jurisdicciones de IIBB cuyo coeficiente da cero). Un concepto
  ausente vale cero.
- El archivo completo **trae todos los ítems y todos los conceptos**
  (derechos, tasa de estadística, IVA, IVA adicional, Ganancias, IIBB por
  jurisdicción). Verificado con 26001IC04147748D de 202607: sus dos ítems
  suman 1.301,80, igual al FOB total. Los ítems y conceptos que faltaban en
  la primera muestra eran porque la muestra tenía líneas salteadas.
- El archivo plano es generado con un sentencia SQL que en caso de no existir datos en Liq, se elimina el Item y queda alterada la secuencia.
  Es un fallo al tomar un Join simple. Todos los despachos tienen una secuencia 1.., i..., n Items sin huecos.

### Procedencia que varía dentro de un despacho

La procedencia sale del conocimiento de embarque y es única por despacho. Sin
embargo, en el archivo de ARCA hay despachos con más de un valor en esa
columna (al menos 50 por mes en 202607 y 202608). Verificado en el `.lst`
original, así que no lo introduce la carga. Ejemplo, 26001IC04147748D:
ítem 1 origen China, procedencia Hong Kong; ítem 2 origen y procedencia
China. Los pares suelen ser un país y un centro comercial o logístico (China /
Hong Kong, Austria / Liechtenstein, varios países europeos / Alemania).

El orden de las columnas no está invertido: dentro de un despacho, la columna
de origen varía en muchos despachos y la de procedencia en pocos (validación
c2 de cada carga; con las columnas invertidas, un despacho de 65 ítems
tendría 10 procedencias).

**Tratamiento:** `item.PaisProcedencia` guarda el valor de cada línea tal como
viene; `caratula.PaisProcedencia` guarda uno solo, el del ítem de mayor FOB.
La validación c lista los despachos afectados. **Pendiente:** confirmar en el
SIM, con un despacho propio que tenga el problema, qué dato es el que difiere;
si la regla de la carátula tiene que ser otra, se recalcula desde `item` sin
volver a cargar los archivos.

## 5. Tipos de datos

| Campo | Access | MySQL | Bytes | Por qué |
|---|---|---|---|---|
| `idOperacion` | Autonumérico (Entero largo) | `INT UNSIGNED` | 4 | Sobra para décadas de operaciones |
| `Periodo` | **Entero largo** | `MEDIUMINT UNSIGNED` | 4 / 3 | Entero (2 bytes) llega a 32.767 y 202608 no entra. Como número ordena y compara bien; en MySQL es la clave de partición |
| `Item` | Entero | `SMALLINT UNSIGNED` | 2 | Hasta 9.999 ítems; como texto "10" se ordena antes que "2" |
| `FobTotalDivisas`, `FobTotalDolares` | Moneda | `DECIMAL(13,2)` | 8 / 6 | Exactos al centavo, hasta 99.999 millones; la suma de control cuadra sin redondear |
| `Monto` | Moneda | `DECIMAL(11,2)` | 8 / 5 | Hay percepciones de centavos (Entero largo los perdía; el formato moneda no cambia el tipo). Hasta 999 millones por concepto e ítem. Es la tabla con más filas: cada byte son ~100 MB por año |
| `CantidadUnidades` | Doble | `DECIMAL(15,3)` | 8 / 8 | Puede tener decimales (kilos) |
| Valor unitario | En consulta | `DECIMAL(18,6)` VIRTUAL | 0 | Se calcula al leer; 6 decimales para productos de fracciones de centavo |
| Códigos (`Codigo`, países, aduana, divisa, vía, unidad) | Texto | `CHAR(n)` ascii | n | Tienen ceros a la izquierda (`010`, `07`) o letras (`DOL`, `IC04`) |

**Por qué no Doble para importes:** guarda los decimales en binario y 0,10
no es exacto; al sumar miles de montos aparecen diferencias como
4.409,9999999. Moneda ocupa lo mismo que Doble en Access. El tipo Decimal de
Access se evita por sus problemas al ordenar y en algunas funciones.

## 5b. Datos que se derivan del número de destinación

`NroAduana` tiene la forma AA AAA TTTT NNNNNN D (`26001IC04151676V`):

| Posiciones | Dato | Ejemplo |
|---|---|---|
| 1-2 | Año de registro | `26` |
| 3-5 | Aduana | `001` |
| 6-9 | Destinación (subrégimen) | `IC04` |
| 10-15 | Número | `151676` |
| 16 | Verificador | `V` |

Aduana y destinación no se guardan aparte: se calculan con `Mid(NroAduana, 3, 3)`
y `Mid(NroAduana, 6, 4)` en Access, y como columnas generadas en MySQL. En la
muestra coinciden con la columna 1 del archivo en las 66 destinaciones; la
carga lo vuelve a validar (b2). En Access, las relaciones con `ADUANAS` y
`DESTINACIONES` se hacen en las consultas, porque no se puede relacionar ni
indexar un campo calculado.

### Dígito verificador (posición 16)

Se calcula con la fórmula de `NroAduana_Valido` (Rutinas.bas, VB6): suma de
los códigos ASCII de los 15 primeros caracteres, módulo 23, más 65 (letra A
a W). En exportación ('MANE' desde la posición 5, que se calcula como
'MANI') se suma 1. I, O y Q se reemplazan por X, Y y Z para no confundirlas
con 1, 0 y la O; el desborde (91) vuelve a A.

Verificada con las 66 destinaciones reales de la muestra (66 de 66) y con el
ejemplo `09073IT15000029M`. Está implementada en:

- MySQL: función `verificador_nro()` en la carga, validación b3.
- API: `src/utils/nroAduana.js`. Acepta el número con o sin la letra; si la
  letra no corresponde, avisa cuál es la correcta.
- Access: `access/NroAduana.bas` (`NroAduanaValido` se puede usar en consultas).

`NroAduana` se guarda completo igual: es como figura en el SIM y en los
documentos, y la letra ocupa un solo byte.

**Exportación:** las destinaciones de exportación usan la misma fórmula sin
el +1. Verificado con `23001EC01051631B`, `23001EC01051785L` y
`24001EC03001005R` (las tres dan la letra correcta; con +1, ninguna). La
rama 'MANE' corresponde a otro tipo de número (manifiestos), no a
destinaciones, así que no afecta a este proyecto; se conserva tal cual para
dar el mismo resultado que el sistema original.

**Periodo:** en Access se guarda sólo el mes y el año sale de las posiciones
1-2. Supuesto a confirmar con el archivo de enero: que el año de registro
coincida siempre con el año del periodo. Una destinación registrada en
diciembre que aparezca en el archivo de enero quedaría con el año anterior.
La validación b2 de la carga lo controla. En MySQL `Periodo` sigue completo
(AAAAMM) porque es la clave de partición de las tres tablas.

## 6. idOperacion en lugar de NroAduana en Item y Liq

`NroAduana` ocupa 16 bytes y un entero 4. En `Item` y `Liq` se ahorran 12
bytes por fila, más lo que arrastran los índices.

| Volumen | Ahorro en MySQL |
|---|---|
| Demo (1-2 meses) | ~100-150 MB: irrelevante |
| Un año | 1 a 1,7 GB, cerca de 20-25 % de `Liq` |

**Decisión:** los dos modelos usan `idOperacion` (autonumérico en `Caratula`)
como vínculo con `Item` y `Liq`. En Access lo que limita es el tope de
**2 GB por .mdb**: un mes completo de `Liq` (5-10 M de filas) lo alcanza, así
que Access sirve para diseñar y probar con muestras, no para el volumen real.

Al dejar de ser clave, `NroAduana` necesita su propio **índice único** en
`Caratula`: sin él se puede cargar dos veces la misma destinación, y buscar
por número recorre toda la tabla. En MySQL el índice único es
`(NroAduana, Periodo)` porque la tabla está particionada por periodo.

Las claves primarias empiezan por `idOperacion` (`Item`: idOperacion, Item;
`Liq`: idOperacion, Item, Codigo) para que el mismo índice sirva al join.
`Item` es numérico: como texto, "10" se ordena antes que "2".

## 7. Nombres

- Columnas con los **mismos nombres en Access y en MySQL** (`NroAduana`,
  `FobTotalDivisas`, `PaisOrigen`, `Codigo`, `Monto`...), para que el modelo se
  explique una sola vez.
- Importes con nombre que dice qué son y en qué moneda: `Caratula.FobTotalDivisas`
  (FOB de la destinación en la divisa de la factura), `Caratula.DivisaFOB` y
  `Item.FobTotalDolares` (FOB **total** del ítem en USD; el archivo no trae
  unitario). `FechaOficializacion` → `Periodo`.
- `PosicionSIM` conserva el nombre del KIT pero con **10 caracteres**: guarda
  la subpartida NCM (`7306.90.90`), que es lo que trae el archivo.
- En MySQL las **tablas van en minúsculas** (`caratula`, `item`, `liq`,
  `paises`...): MySQL en Linux distingue mayúsculas en nombres de tabla y en
  Windows no, así que un dump con `Caratula` puede fallar al pasar de un
  sistema al otro o a TiDB.
- La API conserva sus propios nombres en el JSON (`nro_destinacion`,
  `fob_usd`...) mediante alias en el SQL. Así el front no cambia cuando cambia
  el nombre de una columna.

## 8. Relaciones

- **Caratula → Item → Liq: uno a varios.** En el primer diseño estaban como
  uno a uno, y por eso Access había creado índices únicos sobre `NroAduana` en
  `Item` y `Liq` (sólo admitían un ítem y una línea por destinación).
  `Item → Liq` se relaciona por **(idOperacion, Item)**: sólo con
  `idOperacion` una línea de liquidación no sabe a qué ítem pertenece. En
  Access se exige integridad con actualización y borrado en cascada: borrar
  una carátula borra sus ítems y su liquidación.
- **Tablas del KIT → hechos:** el lado "uno" es la tabla del KIT (estaban
  invertidas: Access las guardaba como si `Caratula` fuera la tabla principal
  de `VIA`, `PAISES`, etc.). Van sin integridad porque Access no puede exigirla con tablas
  vinculadas de otro .mdb.
- **MySQL no usa FOREIGN KEY:** las tablas particionadas de InnoDB no las
  admiten y TiDB tampoco las necesita. La integridad la controla la carga
  (validación h: códigos que no están en el KIT).

## 9. KIT: un registro por código

Las tablas del KIT original guardan historia (varias filas por código con
`FechaInicio`/`FechaFin`). Se toma la de `FechaInicio` más reciente, así
`Codigo` puede ser clave primaria. El SIM guarda la Ñ como `#` en países y
aduanas (`ESPA#A`); se corrige al generar.

`POSICION` se reduce a nivel subpartida: `PosicionSIM` de 10 caracteres
(los primeros 10 de la posición SIM original) con su `DescripcionNCM`
(10.503 subpartidas). En MySQL es la tabla `posicion`, con `IdPosicion`
para achicar `item`.

**Cuidado al reducir:** una subpartida puede tener varias aperturas SIM con
porcentajes distintos (derecho, tasa de estadística, IVA). Antes de quedarse
con una fila por subpartida, conviene ver cuáles difieren:

```sql
SELECT Left(PosicionSIM, 10) AS Subpartida, Count(*) AS Aperturas
FROM POSICION
GROUP BY Left(PosicionSIM, 10)
HAVING Max(PorcientoDerechoImpoExtra) <> Min(PorcientoDerechoImpoExtra)
    OR Max(PorcientoIVA) <> Min(PorcientoIVA)
    OR Max(PorcientoEstadisticaExtra) <> Min(PorcientoEstadisticaExtra);
```

(sobre la tabla POSICION completa, con la posición SIM de 16). En esas
subpartidas los porcentajes de la fila elegida no valen para todos los ítems.

## 10. Importadores en tabla aparte (sólo MySQL)

El nombre viene truncado a 30 caracteres y sin CUIT. En MySQL va en
`importadores` para no repetir 30 bytes por destinación y para poder unificar
variantes de una misma empresa con `IdCanonico` sin tocar los hechos. La
collation `utf8mb4_0900_ai_ci` ya unifica mayúsculas y acentos.
Limitación: dos empresas con los mismos 30 primeros caracteres quedan juntas.

## 11. Particiones por Periodo (sólo MySQL)

Cada mes es una partición. Recargar un mes es vaciar su partición
(`TRUNCATE PARTITION`) sin tocar el resto, y la carga la crea sola leyendo el
periodo del archivo. Los meses se pueden cargar en cualquier orden: la carga
busca la partición donde cae el mes y la divide (lo anterior, el mes y lo
posterior), así que agregar un mes viejo después de uno nuevo no da error.

## 12. Carga desde Node.js; demo en la nube

La carga es un programa Node (`npm run mes`) y no un script SQL para ejecutar
a mano: toma el ZIP tal como se baja de ARCA, no hay rutas que editar, valida
que el periodo del nombre coincida con el de los datos, y deja un informe por
mes. El KIT va aparte (`npm run kit`) porque cambia muy rara vez: las NCM casi
nunca se abren o cierran (las aperturas SIM sí, pero el archivo no las trae).

El procesamiento (staging, `GROUP BY` sobre millones de líneas) se hace en
MySQL local; a TiDB Cloud se sube sólo el resultado. Así el staging no ocupa
espacio en la nube ni consume la cuota mensual de Request Units.

## 13. Importación del KIT y usuarios

- `npm run kit` lee `Kit.mdb` con `mdb-reader` (JavaScript puro): funciona
  igual en Windows y Linux, sin Access, ODBC ni drivers de 32/64 bits.
- Hace `INSERT ... ON DUPLICATE KEY UPDATE` y **nunca borra**: un código que
  desaparece del KIT puede seguir usado en meses ya cargados. En `posicion`
  se conserva `IdPosicion`, que es lo que referencia `item`.
- La tabla `posicion` incluye los porcentajes de importación del KIT
  (derecho y tasa de estadística extra/intrazona, AEC, IVA, IVA adicional,
  impuestos internos): permiten explicar por qué un ítem no trae derechos
  (origen Mercosur, exenciones) y comparar lo liquidado contra lo esperado.
- Dos usuarios: `comex_admin` crea, carga e importa; `comex_api` sólo lee.
  La API se conecta con el de lectura, así una falla en la API no puede
  modificar ni borrar datos.

## 14. Servidor: MariaDB 10.4 (XAMPP)

El servidor del proyecto es MariaDB 10.4.32 (XAMPP), no MySQL 8. Todo se
probó en MariaDB y en MySQL 8; las diferencias que obligaron a cambios:

- **Collation `utf8mb4_unicode_ci`**: `utf8mb4_0900_ai_ci` es sólo de MySQL 8.
- **`NroAduana` y `PosicionSIM` son VARCHAR**: MariaDB no permite columnas
  generadas (aduana, destinación, año, capítulo) sobre un CHAR, porque el
  resultado depende del modo SQL `PAD_CHAR_TO_FULL_LENGTH`. Cuesta 1 byte por
  fila, sólo en `caratula` y `posicion`.
- **`verificador_nro` devuelve `CHAR(1) CHARACTER SET ascii`**: si no, MariaDB
  rechaza compararlo con `NroAduana` (ascii) por mezcla de collations.
- **La carga va en lotes**: un único `LOAD DATA` con el mes entero hizo que
  el servidor cortara la conexión a los 5 millones de líneas. Ahora se envía
  en lotes de 500.000 líneas (cada uno se confirma solo) y cada lote en
  paquetes de 64 KB, por debajo del `max_allowed_packet` de 1 MB que trae
  XAMPP. Probado con la configuración de fábrica de XAMPP (16 MB de buffer
  pool, logs de 5 MB). Los ZIP de ARCA traen 645 bytes sobrantes al final;
  el lector los ignora.
- **Sin `SET PERSIST`**: no existe en MariaDB. Tampoco hace falta: viene con
  `local_infile` activado y el log binario desactivado.

## 15. Nivel de detalle de la mercadería

El archivo de ARCA trae la **NCM a 8 dígitos**: los 6 primeros son el Sistema
Armonizado (internacional, de la OMA) y los 2 últimos, la apertura Mercosur.
No trae la **posición SIM de 16 caracteres** (apertura nacional) ni los
**sufijos de valor** (marca, modelo, versión, características técnicas), que
son los que permitirían comparar productos idénticos. Por eso los análisis
de precios son por subpartida NCM y unidad: dentro de una misma NCM conviven
productos muy distintos y el valor unitario promedio es orientativo.

El resumen por rango (`/api/impo/subpartidas`) acepta capítulo, partida,
subpartida del SA o NCM, y agrupa por NCM y unidad de medida (no se suman
kilos con unidades).

## 16. Datos que no van al repositorio

Los `.LST`, los `.zip` de ARCA y las bases `.mdb` con datos de clientes o
usuarios no se suben a GitHub (`.gitignore`).

## 17. Copia de consulta en TiDB Cloud

MariaDB local es la base de trabajo: ahí se carga y valida cada mes. TiDB
Cloud (Starter: 5 GiB y 50 M de Request Units por mes, gratis) es una copia de
sólo consulta para la API publicada. Tres meses ocupan ~1,6 GB en MariaDB
(`liq` es el 83 %), así que entran completos.

- **Esquema propio (`db/tidb_schema.sql`)**: TiDB no tiene procedimientos ni
  funciones almacenadas (la carga los usa), por eso no se carga ahí. Sin
  `stg_impo`, sin `AUTO_INCREMENT` (los Id se copian de MariaDB para que las
  relaciones queden iguales) y sin particiones (TiDB distribuye los datos por
  su cuenta). Las claves compuestas se declaran `CLUSTERED` para que las filas
  se guarden ordenadas por la clave sin un índice extra, y se agrega un índice
  por `Periodo` en `caratula` e `item`, que en MariaDB resolvía la partición.
- **Copia por bloques de IdOperacion** (`npm run tidb`): lee de MariaDB e
  inserta en TiDB en lotes de 5.000 filas, tres a la vez. Cada bloque se
  termina antes de empezar el siguiente; si se corta, al repetir el comando
  retoma desde el bloque del último IdOperacion copiado (`INSERT IGNORE`).
- **Recarga de un mes**: recargar un mes en MariaDB cambia sus IdOperacion. La
  copia lo detecta (compara el NroAduana de un IdOperacion en ambas bases) y
  pide `--reemplazar`, que borra el mes en TiDB de a 20.000 filas (una sola
  transacción con millones de filas supera los límites de TiDB) y lo copia.
- **Tablas fijas** (KIT y `posicion`) e `importadores` se copian completas
  con `ON DUPLICATE KEY UPDATE`; no dependen del período.
- **Conexión**: TiDB Cloud exige TLS y el usuario lleva el prefijo de la
  instancia (`xxxx.root`). La API usa un usuario `xxxx.comex_api` con sólo
  `SELECT`.

## 18. Matriz de importaciones: secciones, capítulos y grupos de destinación

**Agrupación.** Sección (21) → capítulo (96) de la NCM, la que usa INDEC en
sus publicaciones de comercio exterior. Sale de `posicion.Capitulo` sin
correspondencias externas, y permite validar la carga contra INDEC. Se evaluó
también la de usos económicos (bienes de capital, intermedios, consumo...):
separa mejor dentro de un capítulo, pero necesita la tabla de correspondencia
NCM de INDEC; queda para más adelante.

**Validación (jul-sep 2026 contra INDEC ene-ago 2026).** Con todas las
destinaciones, la sección V daba 24 % (INDEC 6 %) y el total superaba al de
INDEC aun siendo FOB contra CIF. La causa:

- **IC01, importación sin documento de transporte** (US$ 3.821 M): energía
  eléctrica de CAMMESA (2716.00.00), con despachos idénticos repetidos y
  cantidades fuera de escala; probablemente despachos por estimación.
- **ECA1/ECA2, egreso desde Tierra del Fuego** (US$ 1.078 M): producción del
  Área Aduanera Especial que pasa al continente; probablemente INDEC no la
  cuenta como importación.

Sin esas dos, la composición coincide con INDEC dentro de uno o dos puntos,
salvo la sección II (1,9 % contra 7,3 %): el archivo de ARCA trae sólo
importación **a consumo** y INDEC suma la temporaria (soja para procesar) y
courier.

**Grupos de destinación.** `grupo_destinacion` guarda sólo las excepciones;
toda destinación que no figura es CONSUMO. Por defecto el gráfico incluye
CONSUMO, TEMP (nacionalización de temporarias) y ZF (egreso de zona franca),
y deja afuera REDES y AAE, que se pueden sumar con una casilla. El Tablero usa
los mismos grupos y los mismos valores por defecto: sin ellos, la energía
eléctrica de IC01 encabezaba el ranking de NCM con más del triple de la
siguiente e inflaba a los países limítrofes. Pendiente de
confirmar con la despachante el tratamiento de AAE y ZF.

**Cálculo.** Una sola consulta agrupada por periodo, grupo y capítulo (unas
mil filas) que la API guarda en memoria 10 minutos; secciones, filtros y
porcentajes se arman sobre ese resultado. En el gráfico, las 7 categorías más
grandes tienen color propio (paleta categórica en orden fijo, que conservan al
cambiar los filtros) y el resto se agrupa en gris; la tabla de abajo muestra
todas.

## 19. Usuarios con JWT y consultas SQL

**Autenticación.** Login propio con JWT (HS256, 8 h) en lugar de sesiones:
la API es para que la consuma otro front (y más adelante páginas de terceros),
y un token en el encabezado funciona igual desde cualquier origen sin cookies.
Claves con bcrypt (`bcryptjs`, JavaScript puro: instala igual en Windows y en
Render). Dos roles: `consulta` y `admin`. El token sólo dice quién es; si el
usuario sigue activo y qué rol tiene se lee de la base (con un minuto de
caché), así desactivar un usuario corta su acceso sin esperar a que venza el token.
Lo mismo con la clave: el token lleva una huella (16 caracteres del SHA-256 del
hash bcrypt) y la API la compara con la de la clave vigente; si la clave
cambió, el token deja de valer. Así, quien cambia la clave porque sospecha que
alguien la conoce cierra también la sesión de esa otra persona, sin agregar
columnas ni una lista de tokens revocados.

**Dónde viven los usuarios.** Tabla `usuarios` en la misma base. `comex_api`
sigue sin poder modificar los datos de comercio exterior; sobre `usuarios`
tiene SELECT, INSERT, UPDATE y DELETE; la API sólo borra usuarios que nunca
ingresaron (los demás se desactivan, para conservar el historial). En
TiDB la tabla la escribe la API directamente; no se copia desde MariaDB.

**Protección por ruta.** `AUTH_ENABLED` sólo abre o cierra las consultas de
datos (para que la página de prueba siga funcionando mientras el front no
tenga login). Administración de usuarios y SQL libre exigen token de admin
siempre. Freno a la fuerza bruta: 5 intentos fallidos por usuario e IP en 15
minutos.

**Consultas SQL.** Dos niveles:

- *Guardadas*: archivos `.sql` en `api/src/consultas` con título, descripción
  y parámetros con nombre. Las usa cualquier usuario; el front las lista y
  arma la tabla sin saber SQL. Agregar una es agregar un archivo.
- *SQL libre*: sólo admin. La defensa principal es el usuario de la base, que
  no puede escribir; además se acepta una sola sentencia de lectura, se
  bloquean `INTO OUTFILE`, `SLEEP`, bloqueos y la tabla `usuarios`, hay tope
  de tiempo (`max_execution_time` en TiDB/MySQL, `max_statement_time` en
  MariaDB) y de filas (se leen de a una y se corta al llegar al tope, sin
  cargar millones de filas en memoria). Cada ejecución queda en el log.

## 20. Auditoría de actividad

**Qué se registra.** Una fila por pedido a la API en la tabla `auditoria`:
consultas con sus parámetros, ingresos e intentos fallidos, cambios de
usuarios con lo que cambió y SQL libre con su texto. Se descartan los pedidos
automáticos de la página (autocompletado, períodos, catálogos), que serían la
mayoría de las filas sin decir nada de lo que hizo el usuario.

**Cómo.** Un middleware (`middlewares/auditoria.js`) escribe la fila cuando
la respuesta ya salió (`res.on('finish')`): no demora al usuario y, si la
base falla, la consulta igual responde y el error queda en el log. Los
controladores no conocen la auditoría salvo para dejar en `res.locals` un
texto con el detalle (por ejemplo "rol consulta → admin"), que es la única
forma de describir un cambio sin copiar el cuerpo del pedido, donde viaja la
clave. El usuario se guarda como texto: el historial sobrevive aunque el
usuario se elimine, y en un login fallido queda el nombre que se escribió.

**Permisos.** `comex_api` tiene SELECT, INSERT y DELETE sobre `auditoria`,
sin UPDATE: puede registrar y borrar lo vencido, pero no reescribir el
historial. El DELETE es sólo para la retención (`AUDITORIA_DIAS`, 180 días).

**Volumen.** Con el uso del proyecto son cientos de filas por día de unos
200 bytes: menos de 50 MB por año, dentro de los 5 GiB gratuitos de TiDB.

**Hora.** TiDB Cloud trabaja en UTC: el último ingreso se veía 3 horas
adelantado en la página. El pool fija `time_zone = '-03:00'` en cada
conexión (`DB_TIMEZONE`), así `NOW()` da la hora de Argentina en las dos bases.

## 21. Borrar un período desde la página

**Pedido.** Poder quitar un mes de las consultas, o sólo su liquidación, que
es la tabla más grande y la que menos se consulta: sin ella el mes sigue en el
Tablero, Precios, Matriz, etc., y sólo falta el detalle de tributos de cada
despacho.

**Se eligió la página y no un comando de la carga**, aunque eso le da a la API
un permiso que antes no tenía: DELETE sobre `caratula`, `item` y `liq`
(`db/09_borrar_periodos.sql`; sin INSERT ni UPDATE, la API sigue sin poder
cambiar datos). Para que un token robado no alcance: sólo administradores, el
período escrito a mano como confirmación y la clave propia otra vez, con los
errores sumando al freno de intentos. Cada intento queda en la auditoría
(`borrar_periodo`).

**En segundo plano.** Un mes son millones de filas: borrarlas en un solo
pedido superaría el tiempo de espera de Render y el límite de tamaño de una
transacción de TiDB. La API responde 202, borra en tandas de 20.000 filas
(liquidación, ítems y carátulas, de las hojas a la raíz) y la página consulta
el avance cada 2 segundos. Un solo borrado a la vez. Si Render reinicia el
servicio a la mitad, lo hecho queda hecho y repetir el pedido termina el resto.

**Recuperar.** No hay papelera: el mes se recupera cargándolo de nuevo desde
el ZIP de ARCA (`npm run mes`) y copiándolo a TiDB (`npm run tidb -- --periodos
AAAAMM --reemplazar`).

## 22. Varias empresas y tres roles

**Pedido.** El sistema lo va a usar más de un despachante (o estudio): cada
uno tiene que administrar sus propios usuarios y ver sólo su actividad, sin
ver la de los demás. Tiene que ser compatible con el Módulo MARIA, donde
todas las tablas (`CARATULA`, `ITEM`, `LIQ`, `CONFIGURACIONMARIA`, ...) ya
llevan `idEmpresa`.

**Se eligió la opción A: empresa sólo para usuarios y auditoría.** Los datos de
ARCA son públicos y los mismos para todos, así que no se separan por empresa;
lo que se separa es quién administra a quién y quién ve qué actividad. Las
alternativas descartadas: (B) separar también los datos, que no tiene sentido
con datos públicos y multiplicaría el tamaño de la base; (C) una instalación
por cliente, que multiplica el mantenimiento y el costo en la nube.

**Modelo** (`db/10_empresas.sql`):

- Tabla `empresa (IdEmpresa, Nombre, Cuit, Activa, CreadaEn)`. `IdEmpresa` no es
  autoincremental: se puede dar de alta con el mismo número que la empresa
  tiene en MARIA; sin número, se usa el siguiente libre. El CUIT es opcional y
  se controla con su dígito verificador.
- `usuarios.IdEmpresa` y `auditoria.IdEmpresa`.
- Roles:

| Rol | Puede |
|---|---|
| `general` | Todo: empresas, usuarios y actividad de todas las empresas, Períodos, SQL libre |
| `admin` | Usuarios y actividad de **su** empresa. No ve ni toca a los `general` |
| `consulta` | Sólo las consultas |

- La migración pasa los `admin` existentes a `general` (eran los dueños de la
  plataforma) y deja a todos en la empresa 1.
- Una empresa desactivada deja afuera a sus usuarios (login y tokens), salvo
  a los `general`, para que la plataforma no quede sin administración.
- Las empresas no se eliminan, para no perder el historial de auditoría.

**Para MARIA Web.** El mismo esquema sirve tal cual: las tablas de MARIA ya
filtran por `idEmpresa`, así que allí, además, cada consulta de datos lleva
`WHERE idEmpresa = <la del usuario>` (en MARIA los datos sí son privados de
cada empresa). Los tres roles y las reglas de arriba se mantienen; si las dos
aplicaciones comparten la tabla `empresa` y `usuarios`, un mismo usuario
entra a las dos con la misma clave.

## 23. Tope de usuarios y bloqueo por claves erróneas, por empresa

**Pedido.** Poder limitar cuántos usuarios tiene cada empresa, y bloquear a un
usuario después de una cantidad de claves erróneas que fije cada empresa.

**Modelo** (`db/11_limites.sql`): `empresa.MaxUsuarios` y `empresa.MaxIntentos`
(NULL = sin límite; intentos por defecto 5); `usuarios.IntentosFallidos`,
`Bloqueado` y `BloqueadoEn`. Los límites los fija sólo el administrador general.

- **El tope cuenta usuarios activos**, no todos: así desactivar a alguien libera
  el lugar sin perder su historial (los usuarios que ya ingresaron no se borran).
  Se controla al dar de alta, al activar y al pasar un usuario activo a otra
  empresa. Bajar el tope por debajo de los que ya hay no desactiva a nadie.
- **El bloqueo es permanente** hasta que lo levanta un administrador de la
  empresa (o el general). Uno temporal ya existía: el freno de 5 intentos por IP
  en 15 minutos, en memoria. Los dos conviven: el freno temporal frena a quien
  prueba claves desde una IP; el bloqueo protege la cuenta aunque el atacante
  cambie de IP, y queda en la base (sobrevive a un reinicio de Render).
- **Errores seguidos:** entrar bien pone el contador en cero.
- **Bloqueado no entra ni con la clave correcta** y sus sesiones abiertas se
  cierran: si alguien adivinó la clave al quinto intento, no gana nada.
- Sólo cuenta el login. La clave que se pide de nuevo al cambiarla o al borrar un
  período sigue contando para el freno temporal, pero no bloquea: quien la pide
  ya tiene una sesión válida.
- El aviso de bloqueo dice que el usuario existe. Se aceptó: sólo aparece en una
  cuenta que ya recibió varias claves erróneas, y sin él el usuario legítimo no
  sabría por qué no puede entrar.
- Si el bloqueado es el único administrador general, se desbloquea desde la
  consola: `node scripts/crear-usuario.js --usuario X --desbloquear`.
- El contador se suma con un UPDATE y el bloqueo con otro, condicionado
  (`WHERE Bloqueado = 0 AND IntentosFallidos >= ?`): el orden en que se evalúan
  las asignaciones de un mismo UPDATE no es igual en MariaDB y en TiDB.

## 24. Sesiones y conexiones simultáneas

**Pedido.** Que el login funcione como el de MARIA (sesión de PHP con cookie): si
un usuario tiene otra sesión abierta, se cierra; y que una empresa pueda tener
m usuarios dados de alta pero sólo n conectados a la vez (n <= m): la conexión
n+1 no entra.

**Por qué hizo falta una tabla.** El token (JWT) no tiene estado: el servidor no
sabía cuántas sesiones había abiertas. Ahora cada ingreso abre una fila en
`sesiones` (`db/12_sesiones.sql`) y el token lleva su número (`sid`); la API la
controla en cada pedido, sin caché, para que cerrarla valga al instante.

- **Una sesión por usuario.** Entrar desde otro equipo cierra la anterior
  (`otro_ingreso`), y esa página vuelve al login diciendo por qué. Volver a
  entrar el mismo usuario no ocupa otro lugar.
- **Máximo de conexiones por empresa** (`empresa.MaxConexiones`): al entrar se
  cuentan las sesiones vigentes de la empresa dentro de una transacción que
  bloquea la fila de la empresa (`SELECT ... FOR UPDATE`); sin eso, dos ingresos
  al mismo tiempo podían ocupar el mismo último lugar.
- **Latido y vencimiento.** Cerrar la pestaña o el navegador no se puede
  detectar de forma confiable (no siempre hay aviso: cuelgue, corte de luz,
  PC apagada). Por eso la página manda un latido (`POST /auth/latido`) cada
  `SESION_LATIDO_S` segundos (300) mientras está abierta, y una sesión sin señal
  durante `SESION_MINUTOS` (15) vence y libera el lugar. Sin latido, el
  vencimiento tendría que ser largo (horas) para no echar a quien lee una
  pantalla sin tocar nada, y una pestaña cerrada retendría la licencia todo
  ese tiempo. El latido también hace que la pantalla vieja se entere en menos
  de 5 minutos de que se ingresó desde otro equipo o de que un administrador
  la cerró. La última actividad se graba como mucho una vez por minuto, y los
  latidos no quedan en la Actividad. Las vencidas dejan de contar solas.
- **Polling y no WebSocket.** Un socket avisaría al instante, pero pide una
  conexión abierta por usuario, autenticarla, reconectar cuando se corta, y
  Render corta las inactivas; igual haría falta el vencimiento. Para un aviso
  de hasta 5 minutos, un pedido periódico alcanza. Se descartó también avisar
  al cerrar la pestaña (`pagehide` + `sendBeacon`): salta al recargar o navegar
  y a veces no salta al cerrar.
- **Salir** avisa a la API, que cierra la sesión y libera el lugar.
- **Los administradores** ven las conexiones activas (el de empresa, las de la
  suya) y pueden cerrar cualquiera, para destrabar un lugar sin esperar.
- **El administrador general no cuenta ni tiene límite**, para que siempre
  pueda entrar a destrabar una empresa.
- **Se cierran también** al desactivar al usuario, al cambiarle la clave un
  administrador, al bloquearlo, al borrarlo y al desactivar su empresa: el token
  ya dejaba de valer, pero el lugar quedaba ocupado hasta vencer.
- **Token y no cookie.** Lo que importa es que la sesión viva en la base; el
  token sigue viajando en el encabezado. Pasarlo a una cookie `httpOnly` es una
  mejora de seguridad aparte (pide protección contra CSRF).

**Sólo de esta aplicación, por ahora.** La tabla y las reglas son de
Estadísticas; no se comparten con otros sistemas. Si más adelante otra
aplicación usa el mismo login, la sesión ya es del **usuario** y no de la
aplicación (`Aplicacion` sólo registra dónde se abrió): bastaría con que su
login haga lo de `sesiones.abrir()` y cada página lo de `sesiones.controlar()`
sobre la misma tabla.

