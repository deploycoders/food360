# Prompt de incorporación — Antigravity / Food360

Este repositorio contiene Food360. Antes de ejecutar una tarea, lee `AGENTS.md` y `FOOD360_PROJECT_CONTEXT.md`.

Quiero que te incorpores al proyecto usando el código real como fuente principal. No asumas que este documento refleja cada cambio posterior: úsalo como mapa de contexto y comprueba lo que existe actualmente.

## Tu primera tarea

Realiza una inspección técnica del repositorio, sin modificar archivos ni ejecutar operaciones sobre Supabase.

1. Inspecciona el monorepo, aplicaciones, paquetes, scripts, configuración y dependencias.
2. Reconstruye cómo funciona el flujo Admin → API → Supabase y Client → API → Supabase.
3. Identifica autenticación, roles, selección del restaurante/tenant, políticas RLS y autorizaciones del backend.
4. Revisa migraciones, tipos generados, tablas y RPC relacionadas con restaurantes, productos, clientes, mesas, sesiones y pedidos.
5. Identifica componentes y servicios compartidos, sistema visual, patrones responsive y mecanismos de notificación.
6. Revisa los cambios locales de Git, pero no los modifiques.
7. Si Supabase MCP está configurado, verifica que apunta al proyecto Food360 correcto y úsalo únicamente en modo de lectura para inspeccionar metadatos/esquema. No ejecutes SQL de escritura ni apliques migraciones.
8. Compara el esquema remoto con las migraciones y tipos del repositorio. Informa discrepancias con evidencia; no intentes corregirlas automáticamente.

## Resultado esperado

Entrega un documento de incorporación que contenga:

- arquitectura y árbol de aplicaciones/paquetes;
- tecnologías y comandos reales para typecheck, lint, tests y build;
- flujo de autenticación y aislamiento multi-tenant;
- flujo de pedidos públicos, de mesa y administrativos;
- tablas, relaciones, RPC, triggers y políticas relevantes;
- componentes y servicios importantes;
- estado de las incidencias pendientes descritas en `FOOD360_PROJECT_CONTEXT.md`;
- diferencias entre documentación, código, migraciones y esquema remoto;
- recomendaciones priorizadas, separando problemas confirmados de hipótesis.

No implementes todavía. No modifiques archivos. No ejecutes SQL ni cambies datos. Al terminar esta incorporación, espera la tarea concreta que te indique.
