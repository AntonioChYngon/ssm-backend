-- =====================================================================
-- Migración · Informes de seguimiento de recomendaciones pendientes (D26)
-- Aplica sobre una base ya creada con la versión anterior de db/ssm_mariadb.sql.
-- Una base nueva ya trae estos cambios. Se puede ejecutar más de una vez. Los informes existentes quedan como
-- informe del semestre (numero = 1), con todas las recomendaciones del plan, como hasta ahora.
-- Aplícala en cada base (ssm y, si la usas, ssm_pruebas) con la herramienta de base, que antes guarda una copia:
--   npm run base -- migrar db/migraciones/2026-12-03_informes_seguimiento.sql      (o npm run base → opción 4)
-- =====================================================================

ALTER TABLE informe ADD COLUMN IF NOT EXISTS numero INT NOT NULL DEFAULT 1 AFTER fecha_corte;

-- Varios informes por semestre: el número entra en la llave única. Primero se crea la nueva (también sirve de índice
-- a la llave foránea del ciclo), luego se quita la anterior y la nueva toma su nombre.
ALTER TABLE informe ADD UNIQUE INDEX IF NOT EXISTS uq_informe_periodo_n (ciclo_id, fecha_inicio, fecha_fin, numero);
ALTER TABLE informe DROP INDEX IF EXISTS uq_informe_periodo;
ALTER TABLE informe RENAME INDEX uq_informe_periodo_n TO uq_informe_periodo;
ALTER TABLE informe DROP CONSTRAINT IF EXISTS ck_informe_numero;
ALTER TABLE informe ADD CONSTRAINT ck_informe_numero CHECK (numero > 0);

CREATE TABLE IF NOT EXISTS informe_alcance (
    informe_id       BIGINT NOT NULL,
    recomendacion_id BIGINT NOT NULL,
    PRIMARY KEY (informe_id, recomendacion_id),
    CONSTRAINT fk_alcance_informe FOREIGN KEY (informe_id) REFERENCES informe(informe_id) ON DELETE CASCADE,
    CONSTRAINT fk_alcance_recomendacion FOREIGN KEY (recomendacion_id) REFERENCES recomendacion(recomendacion_id) ON DELETE CASCADE
) ENGINE=InnoDB;
