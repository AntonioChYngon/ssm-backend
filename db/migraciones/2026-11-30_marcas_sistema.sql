-- =====================================================================
-- Migración · Marcas del sistema para el panel técnico (D21)
-- Aplica sobre una base ya creada con la versión anterior de db/ssm_mariadb.sql.
-- Una base nueva ya trae esta tabla. Se puede ejecutar más de una vez.
-- Ejecútala como root en cada base (ssm y, si la usas, ssm_pruebas):
--   podman compose exec -T db sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" ssm' < db/migraciones/2026-11-30_marcas_sistema.sql
-- Sin esta tabla el sistema sigue funcionando; el panel solo dirá que no hay registro de recordatorios ni respaldos.
-- =====================================================================

CREATE TABLE IF NOT EXISTS marca_sistema (
    clave           VARCHAR(60) PRIMARY KEY,
    valor           TEXT NOT NULL,
    actualizado_en  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;
