-- =====================================================================
-- Migración · Varias áreas responsables por recomendación (D24)
-- Aplica sobre una base ya creada con la versión anterior de db/ssm_mariadb.sql.
-- Una base nueva ya trae este cambio. Se puede ejecutar más de una vez; no cambia ningún dato:
-- las recomendaciones con una sola área siguen igual.
-- Aplícala en cada base (ssm y, si la usas, ssm_pruebas) con la herramienta de base, que antes guarda una copia:
--   npm run base -- migrar db/migraciones/2026-12-03_varias_areas.sql      (o npm run base → opción 4)
-- =====================================================================

-- Varias áreas unidas con "; " no caben en VARCHAR(250).
ALTER TABLE recomendacion MODIFY area_responsable TEXT NULL;
