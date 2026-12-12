# Conectar Supabase de Food360 a Antigravity mediante MCP

## Recomendación

Conectar primero **el proyecto de Staging de Food360**, no producción. Usar el servidor oficial de Supabase MCP, limitado a un único `project_ref`, en modo `read_only` y con grupos mínimos `database,docs`.

No utilizar una contraseña PostgreSQL, `service_role` key ni credenciales de la aplicación para esta conexión.

## 1. Obtener el Project Reference correcto

Abre el proyecto Food360 en Supabase Dashboard. El `project_ref` es el identificador que aparece en la URL:

`https://supabase.com/dashboard/project/PROJECT_REF`

Confirma que sea el proyecto **Food360 Staging**. No reutilices referencias de KORA ni de otros proyectos.

## 2. Añadir el servidor MCP en Antigravity

En Antigravity IDE:

1. Abre el menú de opciones del panel del agente.
2. Entra en **MCP Servers**.
3. Selecciona **Manage MCP Servers**.
4. Abre **View raw config**.
5. Edita el archivo de configuración y añade la entrada siguiente dentro de `mcpServers`.

En Antigravity, la configuración de workspace puede estar en `.agents/mcp_config.json`; la configuración global está en `~/.gemini/config/mcp_config.json`.

```json
{
  "mcpServers": {
    "supabase-food360-staging": {
      "serverUrl": "https://mcp.supabase.com/mcp?project_ref=YOUR_FOOD360_STAGING_PROJECT_REF&read_only=true&features=database,docs",
      "timeoutSeconds": 600
    }
  }
}
```

Sustituye únicamente `YOUR_FOOD360_STAGING_PROJECT_REF` por la referencia real. Si el archivo ya contiene otros servidores, conserva sus entradas y agrega esta dentro del objeto `mcpServers`; no reemplaces toda la configuración.

## 3. Autenticación

El servidor hosted de Supabase MCP utiliza autenticación OAuth mediante el navegador. En la configuración estándar no hace falta crear manualmente un Personal Access Token (PAT). Inicia sesión en la cuenta Supabase que tiene acceso al proyecto Food360 y concede el acceso solicitado por el flujo de autenticación.

Si Antigravity no inicia automáticamente el flujo, revisa el estado del servidor desde MCP Servers y utiliza la opción Authenticate, si aparece.

## 4. Restricciones de seguridad

- Mantener `read_only=true`.
- Mantener `project_ref` para limitar el servidor al proyecto Food360 Staging.
- Mantener `features=database,docs` salvo que exista una necesidad técnica concreta de ampliar herramientas.
- No habilitar grupos de Edge Functions, Storage, branching, notebooks o administración de cuenta sin necesidad y autorización.
- Mantener aprobación manual de herramientas MCP.
- No pedir al agente que lea filas de tablas con clientes, pedidos o datos personales cuando solo necesita metadatos.
- No usar el MCP para ejecutar migraciones, modificar datos, crear funciones o alterar políticas.
- No confiar en confirmaciones como única barrera: el modo read-only y el alcance de proyecto son las restricciones principales.
- Para Production, configurar otra conexión solo si hay una necesidad concreta, mantenerla read-only, limitarla al proyecto de producción y evitar consultas de datos personales. No se recomienda conectarla inicialmente.

## 5. Prueba de conexión segura

Después de conectarlo, pide al agente:

> Comprueba que el servidor `supabase-food360-staging` está conectado y que apunta al project_ref de Food360 Staging. En modo exclusivamente de lectura, inspecciona solo metadatos: lista de esquemas, tablas, columnas, claves primarias/foráneas, índices, políticas RLS, funciones RPC y migraciones registradas. No consultes filas de negocio ni datos personales. No ejecutes SQL de escritura, migraciones ni cambios. Compara los hallazgos con el repositorio y documenta las discrepancias.

Si el servidor no está disponible, no debe inventar resultados. Debe indicar que el esquema remoto no pudo verificarse y continuar usando el repositorio como única fuente disponible.

## 6. Qué aporta MCP y qué no

MCP permite que Antigravity consulte Supabase cuando una tarea lo necesita. No copia toda la base de datos al repositorio ni garantiza que el modelo recuerde indefinidamente cada tabla. Por eso se necesitan ambas cosas:

- `FOOD360_PROJECT_CONTEXT.md`: decisiones de producto, arquitectura conocida, reglas y contexto histórico.
- Supabase MCP: consulta puntual del esquema remoto real cuando haga falta.

La combinación permite mantener contexto sin pegar un dump completo en cada conversación y sin entregar al agente permisos de escritura sobre la base de datos.
