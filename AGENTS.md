# Instrucciones para agentes — Food360

Antes de trabajar en este repositorio, lee `FOOD360_PROJECT_CONTEXT.md` completo. Ese documento contiene contexto de producto, arquitectura conocida, decisiones previas, incidencias y restricciones.

## Reglas obligatorias

- Inspecciona el repositorio real antes de cambiar código. El código, migraciones y configuración actuales prevalecen sobre recuerdos o documentación antigua.
- Inspecciona `git status` y conserva cambios locales del usuario. Nunca los sobrescribas sin permiso.
- No inventes tablas, columnas, rutas, RPC, variables de entorno ni contratos. Verifica sus definiciones reales.
- Mantén el aislamiento multi-tenant y valida permisos en el servidor. Respeta RLS, grants, `SECURITY DEFINER` y `search_path`.
- No conectes ni compartas Food360 con KORA. Son proyectos separados.
- No ejecutes SQL ni apliques migraciones en Supabase. El usuario ejecuta manualmente el SQL después de revisarlo.
- No ejecutes `db push`, reset, drop, truncate, seed destructivo ni operaciones remotas sin autorización explícita.
- Si se requiere un cambio de base de datos, prepara una migración nueva y entrega el SQL completo, sus precondiciones, riesgos y pasos manuales.
- Si hay MCP de Supabase, úsalo en modo de solo lectura y limitado al proyecto Food360. No consultes ni extraigas datos personales si basta con inspeccionar metadatos/esquema.
- No solicites ni expongas `service_role`, contraseña de Postgres, tokens personales, secretos VAPID o credenciales de producción.
- No cambies reglas de negocio desde el frontend. El servidor es la autoridad para importes, estados, disponibilidad, autorización e idempotencia.
- No realices refactorizaciones amplias ajenas a la tarea. Conserva el sistema visual y patrones existentes.
- No te detengas en una auditoría cuando el usuario solicitó implementar. Completa el trabajo posible y documenta solo los bloqueos reales.
- Ejecuta typecheck, lint, tests y build según los scripts reales del monorepo. No afirmes checks no ejecutados.

## Forma de trabajo

1. Leer `FOOD360_PROJECT_CONTEXT.md`.
2. Revisar Git y la estructura real.
3. Trazar el flujo completo implicado antes de modificar.
4. Buscar todos los consumidores afectados, no solo los archivos mencionados en el prompt.
5. Implementar cambios acotados y coherentes.
6. Validar y reportar archivos, causa raíz, pruebas y pendientes.

Cuando la información de este documento difiera del repositorio o de Supabase, no adivines: explica la discrepancia y confirma el estado real antes de hacer cambios dependientes de ella.
