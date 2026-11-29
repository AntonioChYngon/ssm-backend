-- =====================================================================
-- Migración · Corrección y baja lógica de ciclos de acreditación (D17)
-- Aplica sobre una base ya creada con la versión anterior de db/ssm_mariadb.sql.
-- Una base nueva ya trae este cambio: no la ejecutes ahí. Se puede ejecutar más de una vez.
-- Ejecútala como root en cada base (ssm y, si la usas, ssm_pruebas):
--   podman compose exec -T db sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" ssm' < db/migraciones/2026-11-29_baja_ciclos.sql
-- =====================================================================

-- Un ciclo dado de baja queda en estado BAJA: no cuenta en ninguna consulta y libera a su licenciatura.
ALTER TABLE ciclo_acreditacion DROP CONSTRAINT IF EXISTS ck_ciclo_estado;
ALTER TABLE ciclo_acreditacion ADD CONSTRAINT ck_ciclo_estado CHECK (estado IN ('VIGENTE', 'CERRADO', 'HISTORICO', 'BAJA'));
