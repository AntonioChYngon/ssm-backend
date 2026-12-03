# Decisiones funcionales del SSM

Registro corto de lo que decidió el equipo y cómo se implementa. Fecha de esta versión: 26/11/2026.
Viene de la rama `hu-04-plan` (16/11/2026); se actualizó con lo que ya está en `main`.
Si una decisión cambia, edita su sección y anota la nueva fecha; no borres el historial de Git.

| # | Tema | Estado | Historia |
|---|---|---|---|
| D1 | Correos `@unam.mx` | Vigente: solo dominios de Acatlán | HU-01, HU-02 |
| D2 | Metas medibles | **Implementada con una regla más simple** (D8): cada meta incluye al menos una cifra | HU-04 |
| D3 | Avance que cuenta el resumen | Propuesta, sin implementar | HU-15 |
| D4.1 | Descripción del hito | Propuesta, sin implementar | HU-12 |
| D4.2 | Observación "atendida" | Propuesta, sin implementar | HU-05, HU-08 |
| D4.3 | Canal de notificación | **Descartada**: la HU-10 corregida exige canal dual (correo + aviso en el sistema) | HU-10, HU-11, HU-05 |
| D5 | Corregir un plan DEVUELTO | Implementada (se corrige sobre la misma versión) | HU-04, HU-05 |
| D6 | Catálogo base | Reemplazada: los catálogos salen de Catálogos.xlsx (`db/catalogos_base.sql`) | Todas |
| D7 | Ciclo de acreditación por licenciatura | Implementada en HU-18 | HU-04, HU-06, HU-16, HU-18 |
| D8 | Metas medibles y fecha/% en la captura del plan | Implementada | HU-04, HU-12 |
| D12 | Exportación del informe y enlaces a evidencias | Implementada (Drive pendiente) | HU-09 |

> Las propuestas D2–D4 se discutieron en el Sprint 1 pero su código quedó en la rama `hu-04-plan`, que no se unió.
> Antes de implementarlas, confírmenlas contra `Historias de usuario corregida.docx`.

## D1 · Correos `@unam.mx`
Se mantienen solo `@acatlan.unam.mx` y `@pcpuma.acatlan.unam.mx`. Se revisará en otra iteración.

## D2 · Metas medibles (HU-04)
- Cada meta expresa su objetivo **en porcentaje**, de 0% a 100% (0% sirve para metas de reducción).
  Ejemplo válido: "Capacitar al 80% de la planta docente". Inválido: "Capacitar a 30 profesores".
- El plazo del objetivo es la **fecha de cumplimiento** de la recomendación, que debe estar dentro de la vigencia de 5 años.
- Los porcentajes intermedios se fijan con los hitos (HU-12): `% esperado` entre 1 y 99 y fecha del hito anterior a la fecha de cumplimiento.
- Código: `validarMetaMedible()` en `src/modules/planes/reglas.ts` y `src/lib/reglas.ts` del frontend (misma regla en los dos lados).

## D3 · Avance que cuenta el resumen (HU-15)
Cuenta el **último informe capturado**, no el último aprobado: la `version_informe` más reciente del informe más reciente
del ciclo, en cualquier estado. Así el resumen refleja lo último que reportó la licenciatura.
Con `db/datos_desarrollo.sql` los resultados esperados no cambian (DER 1/1/2, ECO 2/1/0).

## D4.1 · Descripción del hito (HU-12)
- `hito_avance.descripcion` (obligatoria, hasta 255 caracteres): el **entregable verificable** que demuestra el avance.
  Ejemplo: "Programa de actualización aprobado por el Comité de Carrera".
- En la interfaz de Hitos: una fila por hito con *Descripción*, *Fecha hito* y *% esperado*.

## D4.2 · Observación "atendida" (HU-05 y HU-08)
- Columnas nuevas en `observacion_plan` y `observacion_informe`: `atendida_en`, `atendida_por`, `respuesta`.
  Un CHECK obliga a llenar las tres juntas o ninguna.
- **Quién y cómo:** Captura o Auxiliar marca cada observación como atendida escribiendo una **respuesta obligatoria**
  (qué corrigió). Puede desmarcarla mientras el documento siga DEVUELTO.
- **Regla de envío:** el documento no se puede reenviar a revisión mientras tenga observaciones sin atender.
- **Revisión:** el Administrador ve la respuesta junto a cada observación; si no la acepta, devuelve otra vez con una observación nueva.
  El historial completo queda en la base y en la auditoría (HU-03).
- **Interfaz:** en `/licenciatura/observaciones`, cada observación muestra la casilla "Atendida" y, al marcarla, un campo de respuesta.
  El botón "Enviar a validación" muestra cuántas faltan.

## D4.3 · Canal de notificación (descartada, 25/11/2026)
Se proponía que cada usuario eligiera en Mi perfil recibir avisos por correo, en el sistema o ambos. La HU-10 corregida
pide **canal dual** fijo (correo institucional + aviso en el sistema), así que todos los avisos salen por los dos canales
(así funciona desde el parche 10) y el selector se quitó de Mi perfil.

## D5 · Corregir un plan DEVUELTO (HU-04, HU-05)
Se corrige **sobre la misma versión** (sin crear una nueva). Así los ids de las recomendaciones no cambian y cada observación
sigue apuntando a la recomendación que corrige. La trazabilidad queda en `revision_plan`, `observacion_plan` y la auditoría.

## D6 · Catálogo base (reemplazada)
Los catálogos reales vienen de **Catálogos.xlsx**: `db/catalogos/generar_catalogos.py` genera `db/catalogos_base.sql`
(19 licenciaturas, 10 categorías, 9 organismos, 216 áreas) y el seed lo carga siempre. Los datos ficticios de
`db/datos_desarrollo.sql` solo se cargan con `SEED_DATOS_DESARROLLO=true`.

## D7 · Ciclo de acreditación por licenciatura (HU-18)
- HU-18 habla de "un ciclo" con nombre y fechas. Se decidió (26/11/2026) que **cada licenciatura tiene su propio ciclo**,
  porque cada una se acredita con su organismo o IEVA y en fechas distintas, y HU-06 y HU-16 necesitan esos datos por licenciatura.
- La Administradora inicia el ciclo en *Ciclos de acreditación*: licenciatura, organismo o IEVA, nombre (opcional; por defecto
  "AAAA-AAAA"), fecha de emisión de la constancia, inicio y fin de la vigencia y, opcional, la referencia de la constancia.
- Reglas: fechas reales, fin después del inicio, **máximo 5 años**, emisión antes del fin.
- **Un solo ciclo activo por licenciatura** (también como UNIQUE en la base). Mientras no pase su fecha de fin no se puede
  iniciar otro; al iniciar el siguiente, el anterior pasa a `HISTORICO`. Un ciclo con la vigencia ya vencida se registra
  directo como `HISTORICO` (para cargar el histórico de HU-16).
- **Bloqueo automático:** al pasar la fecha de fin, la coordinación no puede capturar ni enviar el plan (y, cuando existan,
  guardar avances ni subir evidencias). Mensaje: "El ciclo de acreditación ha finalizado. Contacte a la Unidad de Planeación
  para iniciar un nuevo ciclo." El día se calcula con la hora de la Ciudad de México.
- **Carpeta de evidencias:** al crear el ciclo se crea `/Evidencias/[Licenciatura]/[nombre]/`. Hoy con el proveedor `local`
  (disco, `CARPETAS_DIR`); Google Drive se conectará con `CARPETAS_PROVEEDOR=drive` cuando la FES dé una cuenta de servicio.
  Ninguna carpeta se borra: las de ciclos anteriores quedan para consulta.
- Se puede corregir el ciclo mientras la coordinación no haya capturado nada; la licenciatura no cambia.
- Endpoints (solo Administradora): `GET /ciclos`, `POST /ciclos`, `PATCH /ciclos/:cicloId`, `POST /ciclos/:cicloId/carpeta`.

## D8 · Metas medibles y fecha/% en la captura del plan (HU-04, HU-12)
- **Metas medibles:** una meta es cuantitativa si expresa al menos una cifra ("Capacitar al 80% de la planta docente",
  "Abrir 3 optativas nuevas"). Se exige al **enviar** el plan, no al guardar el borrador. Reemplaza la propuesta D2,
  que solo aceptaba porcentajes. Es reversible: la regla vive en `esMetaCuantitativa()` (backend) y `esMedible()` (frontend).
- **Fecha compromiso y % esperado desde la pantalla del plan:** cada meta del formulario trae sus campos de fecha y %.
  Son opcionales en el borrador, pero van juntos (si se llena uno se pide el otro) y siguen las reglas de HU-12.
  La pestaña *Metas* sigue funcionando igual; las dos pantallas editan los mismos datos.
- API: `metas` en `POST /ciclos/:id/plan/recomendaciones` y `PUT /recomendaciones/:id` acepta `{ descripcion, fechaCompromiso, porcentajeEsperado }`
  (`null` vacía, ausente conserva lo configurado en Metas) y también el formato anterior de solo texto.
- En discusión con el equipo (25/11/2026): si la pestaña *Metas* se conserva o se retira.

## D9 · Bloque Informe de Seguimiento (HU-07, HU-08, HU-11) · 25/11/2026
Plan completo y lista de decisiones en el proyecto del equipo (`bloque-informe-plan.md` y `bloque-informe-decisiones.md`).
- **Un informe por semestre** (`2026-1`, `2026-2`…), con calendario UNAM: `AAAA-1` = agosto del año anterior a enero y
  `AAAA-2` = febrero a julio. El primer y el último semestre se recortan a la vigencia del ciclo; el corte es el último día.
  Las fechas viven **solo** en la constante `SEMESTRES` de `src/modules/informes/reglas.ts` (comentada para cambiarla).
- El informe se liga a la última versión **APROBADA** del plan; sin plan aprobado no se inicia.
- **% de avance escrito con teclado**, entero de 0 a 100 (HU-07 decía "catálogo"; va en minuta con el cliente).
  También hay un CHECK en la base (`ck_avance_entero`).
- **Evidencia obligatoria solo al 100 %**, y se revisa al enviar. Archivos `.pdf .docx .xlsx .pptx` de hasta 15 MB
  (`EVIDENCIA_MAX_MB`), revisando extensión y firma; los de Office se convierten a PDF con LibreOffice (`SOFFICE_BIN`).
  Sin LibreOffice o si falla la conversión, la interfaz ofrece el enlace (Plan B). La tabla `evidencia` distingue `origen`
  `ARCHIVO`/`URL` y guarda `url_vista` para Drive.
- Carpeta de cada recomendación: `/Evidencias/[Licenciatura]/[Ciclo]/Informe-[semestre]/Rec-[NN]/`, nombres generados por el sistema.
- Estados `BORRADOR → EN_REVISION → APROBADO / DEVUELTO`; las correcciones van sobre la misma versión (como D5).
  El Administrador puede **validar, devolver y reabrir aunque el ciclo haya cerrado**; la coordinación sigue bloqueada por HU-18.
  La reapertura se guarda en `revision_informe` como `DEVUELTO` con su motivo.
- `editable` y `bloqueo` los calcula solo el backend. Otra licenciatura responde 404 (no se revela que el informe exista).
- El Plan de Mejora no se toca: el informe tiene sus propias reglas (`informes/reglas.ts`).
- Para subir o enlazar una evidencia, primero se captura el % de su recomendación (la evidencia cuelga del avance).
- Endpoints (el `id` de un informe es su `version_informe_id`; toda acción responde el informe completo):
  - Consulta: `GET /informes` (filtros `estado`, `licenciaturaId`, `licenciaturaIds`, `cicloId`, `periodo`), `GET /informes/mio`,
    `GET /informes/:id`, `GET /evidencias/:id/archivo`.
  - Coordinación (HU-07): `POST /ciclos/:cicloId/informes`, `PUT /informes/:id/avances/:recomendacionId`,
    `POST /informes/:id/avances/:recomendacionId/evidencias` (multipart `archivo`), `POST …/enlaces`, `DELETE /evidencias/:id`,
    `POST /informes/:id/enviar` (avisa a los Administradores, HU-11).
  - Administrador (HU-08): `POST /informes/:id/validar`, `/devolver` (motivo + observaciones por recomendación), `/reabrir` (motivo).
- Errores: 400 validación, 403 rol, 404 otra licenciatura o recomendación ajena, 409 estado o ciclo cerrado,
  413 peso, 415 tipo, 503 conversión o carpeta (la interfaz ofrece reintentar o el enlace).

## D10 · Auditoría por campo y bitácora (HU-03) · 25/11/2026
- Cada guardado registra **una fila por campo que cambió** (`AuditoriaService.registrarCambios`), con valor anterior y nuevo
  y el rol de la sesión (Captura o Auxiliar). Si nada cambió no se registra nada. Crear y eliminar siguen siendo una fila.
- Plan: categoría, indicador, recomendación, acciones, metas (con fecha y %), área responsable y fecha de cumplimiento.
- Informe: `entidad = avance_recomendacion` con `entidad_id` = **id de la recomendación** y el semestre en el campo
  ("porcentaje · Informe 2027-1", "evidencia agregada · Informe 2027-1"). Así la línea de tiempo de una recomendación
  junta su captura en el plan y su avance en todos los informes. Los cambios de estado van en `version_informe`.
- `GET /auditoria` (Administrador): filtros `rol`, `area` (SESIONES, CUENTAS, PLAN, INFORME, CICLOS), `desde`/`hasta`
  (día de la Ciudad de México), `q`, `licenciaturaIds`, `pagina`, `limite`. La licenciatura de un registro es la de lo que
  se modificó, no la de quien lo hizo. `GET /auditoria/recomendaciones/:id`: línea de tiempo, de lo más antiguo a lo más reciente.
- La bitácora sigue siendo inmutable (triggers `trg_auditoria_sin_update` y `trg_auditoria_sin_delete`). Mi perfil agrupa las
  filas de un mismo guardado en un solo movimiento.

## D11 · Varias licenciaturas para el Administrador (HU-13) · 25/11/2026
- `licenciaturaIds=1,2,3` en `GET /planes`, `/informes`, `/ciclos` y `/auditoria`; sin el parámetro, todas.
- Captura y Auxiliar siguen limitados a su licenciatura: el filtro solo reduce, nunca amplía (pruebas en `test/multicarrera.e2e-spec.ts`).
- Los reportes HU-14 y HU-15 ya aceptan este parámetro y consultan la base real. El dashboard y el histórico (HU-16) todavía usan datos de ejemplo.

## D12 · Exportación del Informe de Seguimiento (HU-09) · 26/11/2026
- `GET /informes/:id/pdf` y `GET /informes/:id/docx`, con el mismo membrete que el plan (HU-06). Los generadores de PDF y Word
  quedaron genéricos en `src/modules/planes/membrete/` (`reporte-pdf.ts`, `reporte-docx.ts`) y los usan plan e informe.
- **Cualquier estado se puede exportar**, pero si el informe no está APROBADO el documento lleva el aviso
  "Versión preliminar: este informe aún no ha sido validado por la Unidad de Planeación". La HU habla del informe validado.
- **Evidencias como hipervínculos clickeables** (anotaciones /Link en el PDF, `w:hyperlink` en Word):
  - enlaces (Plan B) y archivos con vista de Drive: su URL tal cual;
  - archivos en la carpeta local: `FRONTEND_URL/evidencias/:id`, una página del sistema que pide iniciar sesión y abre el PDF.
    El login regresa a esa página (solo se aceptan rutas `/evidencias/...`). El documento avisa que esas evidencias piden sesión.
- **Permisos para evaluadores externos:** dependen de Drive. Cuando exista el proveedor `drive`, las evidencias tendrán `url_vista`
  y el reporte exportará ese enlace; los permisos de visualización se configuran al crear el archivo en Drive.

## D13 · Recordatorios automáticos (HU-10) · 26/11/2026
- La revisión corre al arrancar la API (15 s después) y cada día a `RECORDATORIOS_HORA` (8:00, Ciudad de México).
  `POST /recordatorios/ejecutar` la corre a mano. Sin dependencias nuevas: es un temporizador del propio servicio.
- Solo revisa el **último plan APROBADO** de cada licenciatura con **ciclo activo** (HU-18). Ciclo terminado: no hay avisos.
- **% actual = último informe capturado** (el informe más reciente que registró esa recomendación, en cualquier estado).
  Es el dato con el que trabaja la coordinación; esperar a la validación del Administrador daría avisos atrasados.
  Esta decisión ya se aplica también en HU-14 y HU-15 mediante `ultimosAvances()` de `src/common/avances.ts`; HU-14 añade una fecha de corte opcional.
- **Fecha límite** = fecha de cumplimiento de la recomendación. Se avisa `RECORDATORIOS_DIAS_ANTES` días antes (7) si va < 100 %.
- **Rezago** = venció la fecha de un hito (meta con fecha y %, HU-12) y el % actual es menor; si vencieron varios, cuenta el de
  mayor %. Se avisa en la primera revisión después de la fecha.
- Cada recordatorio se envía **una sola vez** (tabla `recordatorio_enviado`): un aviso por correo e In-App por licenciatura y tipo,
  con indicador, recomendación, meta pendiente, % comprometido vs actual y fecha límite.
- El **banner al iniciar sesión** (`GET /recordatorios`) se calcula en el momento: muestra también las fechas ya vencidas y
  desaparece en cuanto se captura el avance. Nada se bloquea por la fecha (No Bloqueo).

## D14 · Ciclos vigentes reales (CICLOS VIGENTES.xlsx) · 26/11/2026
- `db/catalogos/generar_ciclos.py` genera `db/ciclos_vigentes.sql`. El seed lo carga con `SEED_CICLOS_REALES=true`, después de
  los datos de desarrollo, y **solo crea el ciclo de las licenciaturas que no tienen ninguno**.
- 11 licenciaturas con vigencia. "En proceso" (ARQ, CPAP, RI, RI-SUA, ECO) y sin dato (FIL, HIS, LLH) quedan sin ciclo.
- La fecha de emisión no viene en el Excel: se usa el inicio de la vigencia.
- Actuaría viene sin día ("Julio de 2025 a agosto de 2030"): se registró del 01/07/2025 al 31/08/2030. Excede los 5 años que
  acepta la pantalla de ciclos; confirmar las fechas de la constancia.
- Con datos de desarrollo, ACT, DER, ECO y ARQ conservan sus ciclos de prueba (las pruebas dependen de ellos).

## D15 · Recomendaciones transversales (HU-17) · 26/11/2026
- **Grupo transversal = la "recomendación similar"** que comparten varias carreras (p. ej. "Renovación de equipo de cómputo").
  Usa las tablas que ya tenía el esquema: `grupo_transversal`, `recomendacion_transversal` y `recomendacion.transversal`.
  Una recomendación está en un solo grupo; marcarla en otro la mueve. Borrar un grupo no borra recomendaciones.
- **Etiquetado manual** con selector múltiple en `/admin/transversales`; cada marca o quitada queda en la bitácora (HU-03).
- **Consulta**: el último plan de cada ciclo, con `ciclos=vigentes|historicos|todos` (por defecto vigentes), `licenciaturaIds`
  (D11), `soloTransversales=true`, `grupoId` y texto. Funciona igual sobre ciclos históricos (también se pueden etiquetar:
  es una clasificación de la Unidad de Planeación, no cambia los datos del ciclo).
- **Avance consolidado** = promedio entero del % de las recomendaciones del grupo (último informe capturado, D13); una
  recomendación sin captura cuenta como 0 %.
- **Módulo de consultas (HU-14/15, Christian):** el filtro "Mostrar sólo recomendaciones transversales" se agrega ahí con el
  mismo parámetro `soloTransversales=true` (condición `r.transversal = TRUE`) y el mismo `ultimosAvances()`.

## D16 · Archivo histórico (HU-16) · 27/11/2026
- **Nada se borra:** planes, informes y evidencias de ciclos concluidos se quedan en la base; el ciclo solo cambia a HISTORICO.
- **Filtro obligatorio por vigencia:** la consulta histórica siempre es de UN ciclo, elegido por su vigencia
  ("28 de noviembre de 2019 al 28 de noviembre de 2024 · CONAED"). `GET /historico/ciclos?fecha=` encuentra la constancia
  por una fecha dentro de su vigencia o por su fecha de emisión.
- **Todas las consultas sobre el ciclo elegido:** `GET /historico/ciclos/:id` (plan, informes, resumen HU-15) y el parámetro
  `cicloId` en `/reportes/atencion`, `/reportes/incumplimiento` (HU-14) y `/transversales/*` (HU-17). Sin `cicloId`, los
  reportes siguen igual (ciclo vigente). El detalle y la exportación de planes e informes ya funcionaban con cualquier ciclo.
- **Evidencias históricas:** se abren con el mismo enlace del reporte (`/evidencias/:id`) mientras exista el archivo o la URL.
  Con Drive, la carpeta del ciclo se conserva (HU-18).
- **Coordinación:** consulta los ciclos de su licenciatura en solo lectura; en un ciclo cerrado no puede capturar (HU-18).
- **Datos de prueba:** `db/datos_historicos.sql` (Derecho 2019-2024), cargado por el seed después de los datos de desarrollo.

## D17 · Corrección y baja lógica de ciclos · 29/11/2026
- **Corregir siempre se puede**, aunque la coordinación ya haya capturado plan, informes o evidencias (antes se bloqueaba
  en cuanto existía un plan). La licenciatura no cambia. Cambiar la vigencia no mueve las fechas ya capturadas: la
  pantalla lo advierte.
- **Contraseña otra vez:** `PATCH /ciclos/:id`, `POST /ciclos/:id/baja` y `POST /ciclos/:id/reactivar` piden `contrasena`.
  Si no coincide responde 400 (no 401, para no cerrar la sesión). La baja pide además un motivo (10+ caracteres).
- **Baja lógica:** estado `BAJA` (nuevo valor del CHECK). Nada se borra. Un ciclo dado de baja no aparece en listas de
  planes e informes, dashboards, reportes HU-14/15, transversales ni histórico; la coordinación no puede capturar en él y
  su licenciatura queda libre para registrar el ciclo correcto. La Administración lo sigue viendo en Ciclos (filtro
  "Dados de baja") y puede reactivarlo si la licenciatura no tiene otro ciclo vigente.
- **Bitácora:** "Dio de baja un ciclo" (con el motivo) y "Reactivó un ciclo". Migración: `2026-11-29_baja_ciclos.sql`.

## D18 · Carpetas de evidencias en Google Drive · 29/11/2026
- **Proveedor `drive`** (`src/modules/planes/drive.ts`) con la misma interfaz que el local; se elige con
  `CARPETAS_PROVEEDOR=drive`. Usa la API REST de Drive v3 con `fetch`, sin dependencias nuevas.
- **OAuth de la propia cuenta, no cuenta de servicio:** Google ya no da espacio en Drive personal a las cuentas de
  servicio, así que no podrían guardar archivos en la cuenta del equipo. `npm run drive:autorizar` obtiene un refresh
  token de la cuenta dueña del Drive. Alcance `drive.file`: el SSM solo ve lo que él mismo crea.
- **Misma ruta lógica:** todo vive en `<DRIVE_CARPETA_RAIZ>/Evidencias/[Licenciatura]/[Ciclo]/...` y en la base se
  guarda la misma ruta que con el proveedor local; cambiar de proveedor no toca datos. `npm run drive:sincronizar` crea la
  carpeta de cada ciclo con su enlace y sube las evidencias que estaban en disco. Nunca borra ni sobrescribe.
- **Descarga con sesión:** las evidencias se siguen abriendo desde `/evidencias/:id` (el backend las trae de Drive y
  revisa la licenciatura). El enlace de Drive solo lo abre la cuenta dueña; compartir carpetas con evaluadores externos
  (HU-09) se hace desde Drive.
- **App en "Producción":** con la app OAuth en "Prueba", Google vence el refresh token a los 7 días.

## D19 · Semáforo de riesgo de las recomendaciones · 29/11/2026
- **Reglas deterministas** en `src/common/semaforo.ts` (función pura, con pruebas en cada límite). Gana la primera que
  aplica: 100 % → verde "Cumplida"; sin fecha de cumplimiento o sin metas con fecha y % → gris; venció sin 100 % → rojo;
  avance `SEMAFORO_PUNTOS_ROJO` (10) puntos o más debajo de lo esperado → rojo; sin avance capturado → gris; faltan
  `SEMAFORO_DIAS_AMARILLO` (30) días o menos → amarillo; debajo de lo esperado por menos puntos → amarillo; avance sin
  evidencias → amarillo (`SEMAFORO_SIN_EVIDENCIA_AMARILLO`); lo demás → verde "En tiempo".
- **Lo esperado** es el mayor % de las metas cuya fecha compromiso ya llegó (como HU-08 y HU-10), así que el semáforo no
  contradice los recordatorios. El avance es el del último informe capturado (D13); las evidencias cuentan las de
  cualquier informe de la recomendación.
- **Dónde:** plan validado (a hoy; en borrador o en validación no hay seguimiento y va `null`), informe (con su propio
  % y evidencias, a hoy o a su fecha de corte si ya pasó) y dashboards (conteo por color; la coordinación ve además las
  5 rojas o amarillas más urgentes).
- **Configuración por variables**; un valor inválido usa el predeterminado. Una pantalla de ajustes necesitaría tabla y
  queda para después si el equipo la pide.

## D20 · Calendario y línea del tiempo del ciclo · 29/11/2026
- **Solo lectura**, sin tablas nuevas: `GET /calendario?desde&hasta&licenciaturaIds&cicloId&area&tipos` arma los eventos
  de los ciclos (no dados de baja) cuya vigencia toca el rango. Máximo 400 días por consulta; sin fechas, de 30 días
  atrás a 6 meses adelante.
- **Eventos:** `META` (fecha compromiso y % esperado), `CUMPLIMIENTO` (fecha de cumplimiento), `ENTREGA` (corte de cada
  periodo semestral de D9, exista o no el informe), `RECORDATORIO` (avisos enviados de `recordatorio_enviado`) y `CICLO`
  (inicio y fin de la vigencia; al fin se cierra la captura).
- **Estado:** `CUMPLIDA` si el último avance capturado (D13) alcanzó el % de la meta o 100 % en el cumplimiento; `VENCIDA`
  si la fecha pasó sin alcanzarlo (o el periodo cerró sin enviar el informe); `ENTREGADA` con el informe enviado o
  validado; `PENDIENTE` lo demás; `INFORMATIVO` para avisos y fechas del ciclo. "Vencimientos" es el filtro de estado
  `VENCIDA` en la pantalla.
- **Permisos:** Administración ve todas las licenciaturas (filtro HU-13); Captura y Auxiliar solo la suya aunque pidan
  otra. Cada evento trae el enlace a la pantalla donde se atiende según el rol.
- **Área:** es texto libre en el plan; el filtro compara sin mayúsculas ni acentos y deja fuera los eventos sin área
  (entregas y fechas del ciclo).

## D21 · Panel técnico del sistema · 30/11/2026
- **`GET /sistema/estado`**, solo Administración. Revisa en paralelo, con 10 s máximo cada una y sin efectos
  secundarios: base de datos (`SELECT VERSION()` y tiempo), correo (`verify()` de nodemailer: conecta e inicia sesión
  sin enviar), correos `FALLIDA` (7 días y los últimos 10), carpeta de evidencias (existe y se puede escribir, sin
  crear nada; en Drive por API renueva el acceso y busca la carpeta raíz), LibreOffice (`--version`), última ejecución
  de recordatorios, último respaldo y versión.
- **Nada sensible:** la respuesta se arma campo por campo; los errores pasan por `mensajeSeguro` (solo por su código,
  nunca el texto original, que suele traer servidor, puerto, usuario o ruta); destinatarios enmascarados; ni rutas ni
  servidores. Una prueba e2e revisa que no aparezcan los secretos del entorno de CI.
- **Marcas:** tabla `marca_sistema` (migración `2026-11-30_marcas_sistema.sql`). Los recordatorios guardan su última
  ejecución (o que falló); `npm run respaldo` guarda fecha, base y tamaño. Sin la tabla todo sigue funcionando y el panel
  dice que no hay registro.
- **Respaldo:** `npm run respaldo` corre `mariadb-dump` dentro del contenedor `db` (la contraseña de root no sale del
  contenedor) y guarda `respaldos/<base>-AAAAMMDD-HHMMSS.sql`, fuera de Git (desde D22, con segundos). Advertencia en el panel si el último tiene
  más de 7 días o no existe.
- **Semáforo del panel:** el peor estado manda (error → rojo; advertencia o sin configurar → amarillo).

## D22 · Copias de seguridad y estado inicial de la base · 01/12/2026
- **`npm run base`** (o doble clic en `base-datos.cmd`): menú con 1) crear copia de seguridad, 2) cargar una copia y
  3) regresar la base a su estado inicial. También por comando: `npm run base -- respaldar`, `restaurar [archivo]` y
  `reiniciar [--cuentas="ruta.json"] [--sin-apartar]`. `npm run respaldo` sigue igual y usa el mismo código.
- **Siempre sobre `DB_NAME`** del `.env`. Una copia solo se carga en la base de la que salió (se lee su encabezado
  `-- Current Database`): nunca se mezcla `ssm` con `ssm_pruebas`.
- **Borrar exige confirmar** escribiendo el nombre exacto de la base (o `--confirmar=<base>`), y antes se guarda una
  copia automática del estado actual. Si el backend responde en `PORT`, se avisa que hay que detenerlo.
- **Estado inicial:** `DROP DATABASE` + `db/ssm_mariadb.sql` adaptado al nombre de la base (solo cambian el
  `CREATE DATABASE` y el `USE` iniciales; si el archivo cambia de forma, se niega) + `seed` con las variables `SEED_*`
  + en bases de pruebas, las cuentas del JSON (`CUENTAS_PRUEBAS_JSON` o la ruta que se escriba). Los permisos de
  `ssm_app` sobreviven al `DROP DATABASE` porque son por nombre de base.
- **Dominios de correo:** si `DOMINIOS_PERMITIDOS` no es el par de la FES (p. ej. la base de pruebas acepta gmail.com
  para las cuentas del equipo), tras el esquema se rehace el CHECK `ck_usuario_correo_institucional` con esos dominios;
  si no, el seed falla al crear esas cuentas. Cada dominio se valida antes de ponerlo en el SQL.
- **Evidencias:** con `CARPETAS_PROVEEDOR=local`, al reiniciar la carpeta `CARPETAS_DIR` se aparta (se renombra a
  `<carpeta>-antes-<sello>`, el mismo sello del respaldo automático), nunca se borra. Las copias de la base no incluyen
  archivos de evidencias. En Drive por API no se toca nada.
- **Contenedor:** se usa `podman exec -i <contenedor>` (no `podman compose exec -T`, que en podman-compose no conecta la
  entrada estándar). El contenedor se encuentra por la etiqueta `com.docker.compose.service=db`; `DB_CONTENEDOR` lo fija
  si hay varios. La contraseña de root se lee dentro del contenedor. Respaldos: `<base>-AAAAMMDD-HHMMSS.sql`.

## D26 · Informes de seguimiento de recomendaciones pendientes · 03/12/2026
- Objetivo del equipo: que la coordinación muestre su avance a lo largo del semestre hasta tener todo al 100 %, **sin
  pedir a la Administración que reabra** el informe.
- Cuando el informe más reciente del semestre está **validado**, el ciclo sigue abierto y hay recomendaciones por debajo
  de 100 % (según su último informe, D13), la coordinación usa `POST /ciclos/:cicloId/informes/seguimiento` y obtiene
  otro informe del mismo semestre (`informe.numero` = 2, 3…; título "2027-1 · Seguimiento 2") que **solo** trae esas
  recomendaciones (`informe_alcance`), con su mismo número del plan. Empieza con el último % (y el de cada meta) de cada
  una; evidencias y observaciones no se copian. Se envía, revisa y valida igual que cualquier informe.
- Requisito de validación: con el anterior en borrador, devuelto o en revisión no se puede iniciar otro (409 con el
  motivo, que también llega en `GET /informes/mio` → `seguimiento`). Así nunca hay dos informes editables a la vez.
- `GET /informes/mio` devuelve el informe más reciente del semestre; los demás pasan a `anteriores`. "Iniciar informe
  del semestre" también devuelve el más reciente. No se reabre un informe si ya existe uno de seguimiento posterior.
- El "último %" (D13) ordena por corte, fin, **número de informe**, versión y avance. El calendario solo marca la entrega
  del informe del semestre (`numero = 1`). Migración `2026-12-03_informes_seguimiento.sql` (la llave única del
  periodo incluye `numero`).

## D25 · % de avance por meta · 03/12/2026
- Si la recomendación tiene metas, el informe pide el % de **cada meta** (entero de 0 a 100) y el total lo calcula el
  backend; `avance_recomendacion.porcentaje` guarda ese total, así semáforo, reportes y dashboards no cambian.
  Sin metas se sigue escribiendo el total. Tabla nueva `avance_meta` (migración `2026-12-03_avance_por_meta.sql`).
- **Ponderado por lo que aporta cada meta** (decisión del equipo): los % esperados son acumulados, así que con
  30 % y 70 % las metas pesan 30 y 70; con 30, 70 y 90 pesan 30, 40 y 30 (la última llega hasta 100). Si alguna no
  tiene % esperado o no van en aumento, todas pesan igual. Se redondea hacia abajo: 100 solo con todas al 100 %.
- API: `PUT /informes/:id/avances/:recomendacionId` con `{ metas: [{ metaId, porcentaje }], observaciones }`; con metas
  es obligatorio mandar todas (400 si falta alguna, sobra o se repite) y `porcentaje` se ignora. El detalle trae en cada
  meta `id`, `porcentaje` y `peso`, y `calculadoPorMetas` en la recomendación. La bitácora registra "avance por meta".
- Los avances capturados antes conservan su total; las metas aparecen sin % hasta que se vuelvan a guardar.
- PDF/Word del informe: cada meta muestra "→ avance N%".

## D24 · Varias áreas responsables por recomendación · 03/12/2026
- La captura elige una o varias áreas del catálogo (máximo 10). Se guardan en `recomendacion.area_responsable` unidas
  con `"; "` (ningún nombre del catálogo lleva `;`), así exportaciones, bitácora y calendario siguen leyendo un texto.
  La columna pasa a `TEXT` (migración `2026-12-03_varias_areas.sql`). `recomendacion_area` sigue como legado.
- API: `areasResponsables: string[]` en la captura y en el detalle; `areaResponsable` (texto unido) se conserva y
  todavía se acepta en la captura si no llega la lista. Cada área se valida contra el catálogo activo; el 400 nombra
  las que no están.
- Calendario: el filtro por área sigue buscando dentro del texto; la lista de áreas sugeridas separa cada una.
- **Migraciones con la herramienta:** `npm run base -- migrar [archivo]` (opción 4 del menú) aplica un script de
  `db/migraciones` como root a la base de `DB_NAME`, con copia previa. Se niega si el script trae `USE`,
  `CREATE DATABASE` o `DROP DATABASE`. (`podman compose exec -T` no conecta la entrada estándar con podman-compose.)

## D23 · Fotos .jpg como evidencia · 03/12/2026
- Se aceptan `.jpg` y `.jpeg` (firma `FF D8 FF`). Se convierten a PDF en el backend (`informes/imagen-pdf.ts`), sin
  LibreOffice: el JPEG se inserta tal cual (filtro DCTDecode), sin perder calidad, centrado en una hoja carta con
  márgenes (horizontal si la foto es horizontal). Se respeta la orientación EXIF de los celulares.
- Un archivo con firma de JPEG pero sin imagen válida responde 415. El esquema no cambia: se sigue guardando un PDF.

## Bases de datos existentes
Cada cambio de esquema tiene su script en `db/migraciones/`. En desarrollo es más fácil recrear la base:
`npm run base -- reiniciar` (D22). La forma anterior sigue sirviendo para la base `ssm`: `podman compose down`,
`podman volume rm ssm-backend_ssm-db`, `podman compose up -d db correo` y `npm run seed`.
