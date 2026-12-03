-- =====================================================================
-- Migración · % de avance por meta en el Informe de Seguimiento (D25)
-- Aplica sobre una base ya creada con la versión anterior de db/ssm_mariadb.sql.
-- Una base nueva ya trae esta tabla. Se puede ejecutar más de una vez. No cambia los avances ya capturados:
-- su total se conserva hasta que la coordinación capture el % de cada meta.
-- Aplícala en cada base (ssm y, si la usas, ssm_pruebas) con la herramienta de base, que antes guarda una copia:
--   npm run base -- migrar db/migraciones/2026-12-03_avance_por_meta.sql      (o npm run base → opción 4)
-- =====================================================================

CREATE TABLE IF NOT EXISTS avance_meta (
    avance_id   BIGINT NOT NULL,
    meta_id     BIGINT NOT NULL,
    porcentaje  DECIMAL(5,2) NOT NULL,
    PRIMARY KEY (avance_id, meta_id),
    CONSTRAINT fk_avmeta_avance FOREIGN KEY (avance_id) REFERENCES avance_recomendacion(avance_id) ON DELETE CASCADE,
    CONSTRAINT fk_avmeta_meta FOREIGN KEY (meta_id) REFERENCES meta(meta_id) ON DELETE CASCADE,
    CONSTRAINT ck_avmeta_porcentaje CHECK (porcentaje >= 0 AND porcentaje <= 100 AND porcentaje = FLOOR(porcentaje))
) ENGINE=InnoDB;
