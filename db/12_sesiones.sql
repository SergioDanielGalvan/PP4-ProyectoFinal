-- =====================================================================
--  SESIONES Y CONEXIONES SIMULTÁNEAS
--  Ejecutar UNA VEZ como root, después de 11_limites.sql.
--
--  Cada ingreso abre una sesión en esta tabla; el token la nombra (sid) y la
--  API la controla en cada pedido. Así:
--    - un usuario tiene UNA sesión: si entra desde otro equipo, la anterior se
--      cierra (Motivo 'otro_ingreso') y esa página vuelve al login;
--    - empresa.MaxConexiones (n) limita las sesiones vigentes de la empresa: la
--      n+1 no entra. Puede haber más usuarios dados de alta (MaxUsuarios, m)
--      que conexiones: n <= m. NULL = sin límite. Los administradores
--      generales no cuentan ni tienen límite (Cuenta = 0);
--    - mientras la página está abierta manda un latido cada 5 minutos; una
--      sesión sin señal durante SESION_MINUTOS (15 por defecto) vence y libera
--      el lugar: es quien cerró la pestaña o el navegador sin Salir;
--    - Salir la cierra en el momento ('salida'), y un administrador puede cerrar
--      cualquiera de su empresa ('admin').
--
--  Es sólo de esta aplicación. La columna Aplicacion queda por si en el futuro
--  otra aplicación comparte el login: la sesión es del usuario, y las
--  conexiones de la empresa se contarían entre las dos.
--
--  En TiDB: las mismas sentencias, de a una; el GRANT con el usuario con
--  prefijo ('xxxx.comex_api'@'%').
-- =====================================================================

-- Sin comentarios dentro de las sentencias: el SQL Editor de TiDB junta las
-- líneas y un "--" se comería el resto. Columnas:
--   IdSesion  aleatorio, va en el token
--   Cuenta    0 = administrador general: no ocupa lugar
--   Motivo    salida, otro_ingreso, inactividad, admin, clave, baja, desactivado,
--             bloqueo, empresa_inactiva
CREATE TABLE IF NOT EXISTS comex.sesiones (
  IdSesion        CHAR(32) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  IdUsuario       INT UNSIGNED NOT NULL,
  IdEmpresa       INT UNSIGNED NOT NULL,
  Cuenta          TINYINT(1) NOT NULL DEFAULT 1,
  Aplicacion      VARCHAR(20) CHARACTER SET ascii NOT NULL DEFAULT 'impo',
  CreadaEn        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UltimaActividad DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  Ip              VARCHAR(45) NULL,
  Navegador       VARCHAR(200) NULL,
  CerradaEn       DATETIME NULL,
  Motivo          VARCHAR(20) CHARACTER SET ascii NULL,
  KEY ix_sesiones_usuario (IdUsuario, CerradaEn),
  KEY ix_sesiones_empresa (IdEmpresa, CerradaEn, UltimaActividad)
);

ALTER TABLE comex.empresa ADD COLUMN IF NOT EXISTS MaxConexiones INT UNSIGNED NULL AFTER MaxUsuarios;

-- DELETE: para borrar las sesiones cerradas hace más de AUDITORIA_DIAS
GRANT SELECT, INSERT, UPDATE, DELETE ON comex.sesiones TO 'comex_api'@'localhost', 'comex_api'@'10.0.0.%';
