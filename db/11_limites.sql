-- =====================================================================
--  LÍMITES POR EMPRESA: tope de usuarios y bloqueo por claves erróneas.
--  Ejecutar UNA VEZ como root, después de 10_empresas.sql
--  (o pegándolo en la pestaña SQL de phpMyAdmin).
--
--  empresa.MaxUsuarios   cuántos usuarios ACTIVOS puede tener la empresa.
--                        NULL = sin tope. Si ya los tiene, no se pueden dar
--                        de alta ni activar más (los que hay siguen entrando).
--  empresa.MaxIntentos   claves erróneas SEGUIDAS que bloquean a un usuario.
--                        NULL = no se bloquea nunca. Por defecto 5.
--  usuarios.IntentosFallidos  contador; vuelve a 0 al entrar bien o al
--                        desbloquearlo.
--  usuarios.Bloqueado    1 = bloqueado por exceso de intentos: no entra ni
--                        con la clave correcta, y sus sesiones abiertas se
--                        cierran. Lo desbloquea un administrador (pestaña
--                        Usuarios) o el script crear-usuario.js --desbloquear.
--
--  No hacen falta permisos nuevos: comex_api ya puede modificar usuarios
--  y empresa.
--
--  En TiDB: las mismas sentencias, de a una (Run ejecuta la del cursor).
--  Cada ALTER agrega una sola columna: TiDB no acepta varias columnas con
--  AFTER en un mismo ALTER en todas las versiones.
-- =====================================================================

ALTER TABLE comex.empresa ADD COLUMN IF NOT EXISTS MaxUsuarios INT UNSIGNED NULL AFTER Activa;
ALTER TABLE comex.empresa ADD COLUMN IF NOT EXISTS MaxIntentos TINYINT UNSIGNED NULL DEFAULT 5 AFTER MaxUsuarios;

ALTER TABLE comex.usuarios ADD COLUMN IF NOT EXISTS IntentosFallidos TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER Activo;
ALTER TABLE comex.usuarios ADD COLUMN IF NOT EXISTS Bloqueado TINYINT(1) NOT NULL DEFAULT 0 AFTER IntentosFallidos;
ALTER TABLE comex.usuarios ADD COLUMN IF NOT EXISTS BloqueadoEn DATETIME NULL AFTER Bloqueado;
