# Food360 — Contexto permanente del proyecto

> Documento de incorporación para asistentes de programación (Antigravity, Gemini, Codex, Cursor u otros).  
> **Última actualización:** 6 de diciembre de 2026.  
> **Regla de confiabilidad:** este documento conserva decisiones e información compartida durante el desarrollo. No sustituye la inspección del repositorio ni la verificación del esquema desplegado. Cuando un dato esté marcado como pendiente de verificar, no debe tratarse como estado actual confirmado.

## 1. Qué es Food360

Food360 es una plataforma SaaS multi-tenant orientada a restaurantes. Cada restaurante administra su presencia digital y sus operaciones mediante un panel administrativo, mientras sus clientes interactúan con una experiencia pública del restaurante.

La experiencia pública contempla la presentación del restaurante, su carta/catálogo, consulta de productos, carrito y creación/seguimiento de pedidos. También existe un flujo de pedidos asociados a mesas mediante códigos QR. El panel administrativo permite gestionar la operación del restaurante y consultar los pedidos.

Food360 debe poder atender restaurantes independientes y mantener un aislamiento estricto entre tenants. Los datos, pedidos, mesas, clientes, configuraciones y permisos de un restaurante no deben quedar accesibles desde otro restaurante.

Food360 no debe confundirse con KORA: KORA es otro producto/proyecto POS separado. Food360 es el producto de restaurantes descrito aquí. No compartir bases de datos, credenciales, referencias de proyectos Supabase ni decisiones específicas de KORA salvo que el usuario lo solicite expresamente.

## 2. Arquitectura técnica conocida

La estructura conocida del repositorio es un monorepo pnpm con estas aplicaciones y paquetes:

- `apps/admin`: panel administrativo para restaurantes.
- `apps/client`: experiencia pública utilizada por los clientes del restaurante.
- `apps/api`: backend/API.
- `packages/types`: tipos y utilidades compartidas.

Tecnologías conocidas por el trabajo previo:

- TypeScript.
- React / Next.js para las aplicaciones web.
- Express para la API.
- Supabase y PostgreSQL como plataforma de datos.

**Importante:** esta descripción es un mapa inicial. Antes de cambiar código, inspecciona `package.json`, `pnpm-workspace.yaml`, la estructura actual, configuraciones, rutas, servicios, tipos, componentes y documentación del repositorio. No asumas que los nombres o límites entre módulos siguen exactamente iguales.

## 3. Principios de arquitectura y desarrollo

1. **Multi-tenancy primero.** Toda lectura o escritura de datos de negocio debe quedar limitada al restaurante correcto. Verificar tenant en el servidor; no confiar únicamente en IDs enviados desde el navegador.
2. **Servidor como autoridad.** Precios, totales, estados, permisos, reglas de pedidos e importes deben validarse en backend/RPC. El frontend presenta y solicita; no es la autoridad de negocio.
3. **Contratos coherentes.** Cuando se modifique una respuesta API, revisar tipos compartidos, servicios, adaptadores y consumidores tanto de Admin como de Client.
4. **Idempotencia.** Las operaciones públicas que puedan reintentarse —creación de pedidos, agregados, pagos o canjes— deben evitar duplicaciones.
5. **Seguridad de Supabase.** Respetar RLS, permisos, grants, `SECURITY DEFINER`, `search_path`, validaciones de tenant y tokens públicos. No ampliar permisos como solución rápida.
6. **Cambios DB controlados.** No ejecutar SQL en Supabase ni modificar bases remotas sin autorización explícita del usuario. Preparar migraciones nuevas y SQL completo para revisión/ejecución manual. No editar migraciones ya aplicadas para cambiar su historia.
7. **Cambios acotados.** Investigar la implementación existente y corregir la causa real. Evitar refactorizaciones generales o nuevas abstracciones si no son necesarias.
8. **No fingir verificaciones.** Informar qué comandos se ejecutaron, qué pasó y qué no se pudo validar. No afirmar pruebas de producción si no se probaron en producción.
9. **No inventar esquema.** Si el repositorio, tipos o migraciones no concuerdan con Supabase, identificar la discrepancia. Consultar el esquema real mediante una conexión autorizada de solo lectura o pedir el artefacto SQL correspondiente.
10. **Preservar datos.** No truncar, borrar, reiniciar, recrear ni alterar datos de staging/producción sin autorización explícita y alcance confirmado.

## 4. Modelo de dominio conocido

### Restaurantes

La tabla `restaurants` contiene, entre otros, datos de identificación y presentación del restaurante, slug/dominio, datos de contacto, configuración de moneda y otros datos públicos.

Campos que han aparecido en la estructura compartida:

- `id`, `name`, `slug`, `custom_domain`.
- `legal_name`, `phone`, `email`, `address`.
- `currency`, `timezone`, `tax_rate`.
- `public_page_published`, `public_id`.
- `payment_info`, `logo_url`, `logo_public_id`.
- enlaces/redes como `instagram_url`, `google_business_url`, `tiktok_url`, `whatsapp_url`.

La estructura exacta, nulabilidad, índices y restricciones deben verificarse en el esquema actual.

### Productos

La tabla `products` ha incluido campos como:

- `id`, `restaurant_id`, `category_id`, `name`, `description`, `price`.
- `is_active`, `is_out_of_stock`, `image_url`.
- `preparation_time_minutes`.
- Campos de modelos 3D: `is_3d`, `glb_url`, `usdz_url`, `model_3d_enabled`, `model_3d_url`, `model_3d_public_id`.

No asumir moneda independiente por producto: el diseño compartido hasta ahora utiliza `restaurants.currency` como moneda del restaurante y `products.price` como importe numérico. Verificar el esquema antes de cambiarlo.

### Pedidos y artículos

La tabla `orders` ha incluido:

- `id`, `restaurant_id`, `customer_id`, `table_id`.
- `origin`, `status`, `payment_method`, `payment_receipt_url`.
- `total_amount`, `scheduled_for`, `created_at`, `updated_at`.
- `table_session_id`, `delivery_address`, `delivery_instructions`.
- `public_tracking_token_hash`, `public_order_code`.
- `customer_name_snapshot`, `customer_phone_snapshot`.

La tabla `order_items` ha incluido:

- `id`, `order_id`, `product_id`, `quantity`, `unit_price`, `product_name`.

Los nombres y restricciones exactos deben verificarse en migraciones y en la base remota. Los campos snapshot de nombre/teléfono se incorporaron para preservar los datos de contacto que tenía el cliente al momento del pedido, aunque la ficha del cliente cambie posteriormente.

### Mesas y configuración QR

Se conoce una tabla `restaurant_qr_settings` con campos como:

- `restaurant_id`.
- `table_count`.
- `allow_self_ordering`.
- `require_table_number`.
- `service_tax_percentage`.
- `updated_at`.

También existe o existió un modelo de mesas y sesiones de mesa. Verificar sus nombres, relaciones y reglas actuales antes de implementar.

### Clientes y teléfonos

Se implementó previamente normalización de teléfonos con un campo `customers.phone_normalized` generado, además de un índice único compuesto por restaurante y teléfono normalizado. El propósito es reconocer el mismo número aunque el usuario lo introduzca con formatos distintos.

Los pedidos conservan `customer_name_snapshot` y `customer_phone_snapshot`, de modo que el historial del pedido no cambia si luego se actualiza el nombre o teléfono de la ficha del cliente.

## 5. Flujos principales que debe comprender el agente

Antes de tocar un área, reconstruir su flujo de punta a punta:

### Flujo público

Restaurante público → carta/productos → carrito → identificación/datos requeridos → pedido → confirmación/seguimiento.

Para pedidos originados por QR de mesa debe conservarse el restaurante, la mesa y, cuando corresponda, la sesión de mesa a lo largo de la navegación y de la creación del pedido.

### Flujo administrativo

Usuario autenticado → tenant/restaurante activo → permisos/rol → servicios API o consultas autorizadas → componentes de gestión.

No asumir que el tenant seleccionado por la interfaz es suficiente para autorizar una operación: el backend debe volver a validar identidad, rol y pertenencia al restaurante.

### RPC de pedidos conocidas

En una auditoría anterior se revisaron estas funciones:

- `create_admin_order(uuid,uuid,text,uuid,text,text,jsonb,text,text)`.
- `create_public_order(uuid,text,text,text,text,jsonb,timestamp without time zone)`.
- `create_public_order_with_details(uuid,text,text,text,text,jsonb,timestamp without time zone,text,text,uuid,text)`.

También se mencionó una operación `edit_order_items`.

Los cuerpos completos, las firmas exactas actuales, triggers, grants y definiciones desplegadas **deben verificarse** antes de modificarlos. En una auditoría anterior las tres RPC anteriores eran `SECURITY DEFINER` con estos `search_path`:

- `create_admin_order`: `public, pg_temp`.
- `create_public_order`: `pg_catalog, public, pg_temp`.
- `create_public_order_with_details`: `public, extensions, pg_temp`.

Esto es contexto histórico aportado durante el desarrollo, no una garantía del estado actual. No modificar estas propiedades sin analizar las implicaciones de seguridad.

## 6. Estado monetario y fiscal conocido

El proyecto requiere soportar monedas diferentes según el país/restaurante. La moneda se identifica internamente mediante código ISO 4217; el símbolo es solo presentación.

Ejemplos:

- `VES` → `Bs`.
- `BRL` → `R$`.
- `ARS` → `$`.
- `EUR` → `€`.
- `USD` → `$`.
- `COP` → `$`.
- `MXN` → `$`.
- `PEN` → `S/`.
- `CLP` → `$`.
- `UYU` → `$U`.
- `PYG` → `₲`.
- `BOB` → `Bs`.

No usar símbolos como identificadores ni cambiar importes automáticamente al cambiar la moneda de un restaurante.

### Estado reportado de la implementación

- `restaurants.currency` existe en el modelo conocido.
- `restaurants.tax_rate` existe en el modelo conocido.
- `restaurant_qr_settings.service_tax_percentage` existe en el modelo conocido.
- `products.price`, `order_items.unit_price` y `orders.total_amount` son importes numéricos en el modelo inspeccionado.
- En las RPC de pedidos revisadas anteriormente no se encontró aplicación de `tax_rate`, `service_tax_percentage` ni snapshots monetarios/fiscales.
- En el contexto reportado, `orders` aún no tenía snapshots de moneda ni desglose fiscal. Confirmar siempre contra el esquema remoto real.
- Se creó `packages/types/src/currency.ts` con una utilidad compartida `formatCurrency` y se exportó desde `packages/types/src/index.ts`.
- Según el último reporte, esa utilidad todavía no estaba conectada en todas las pantallas Admin y Client y no se habían ejecutado las verificaciones posteriores. Confirmar el estado del árbol de trabajo antes de continuar.

### Dirección de diseño acordada

- Centralizar el formato monetario y consumir la moneda real del restaurante en Admin y Client.
- El servidor debe determinar los importes autorizados; las interfaces no deben calcular impuestos de forma independiente.
- Mantener impuestos configurables y opcionales; no asumir que todos los restaurantes deben cobrar IVA.
- Separar impuesto de cargo de servicio. La mera existencia de `service_tax_percentage` no significa que deba aplicarse.
- Guardar snapshots de moneda, tasas y cantidades fiscales aplicadas para que los pedidos históricos no cambien al actualizar la configuración.
- No convertir automáticamente precios cuando cambia la moneda del restaurante. Solicitar confirmación y exigir revisión de precios.
- Definir política de edición de pedidos para evitar reinterpretar operaciones históricas.
- Una calculadora flotante de tasas para restaurantes configurados en VES es una herramienta auxiliar; nunca debe alterar precios, pedidos ni registros contables.
- No implementar proveedores de tasas ni scraping hasta validar fuentes, términos, frecuencia, límites y fallback.

## 7. Incidencias y trabajo pendiente reportado

Esta lista refleja incidencias compartidas recientemente. No significa que sigan presentes después de cambios posteriores: comprobar cada una antes de intervenir.

1. **QR de mesa:** se reportó que el QR abre el panel Admin en lugar de la página pública del restaurante. El QR debe abrir el sitio público y conservar un identificador seguro de mesa a lo largo del flujo.
2. **Modalidad del pedido desde mesa:** se reportó que aparecen opciones como “en local”, “para llevar” y delivery sin adaptarse al contexto. Para QR de mesa, “en local” debe ser la opción predeterminada; no pedir dirección de delivery cuando no corresponde. Evaluar si permitir “para llevar” como alternativa, conservando las validaciones necesarias.
3. **Edición de comanda pública:** el cliente puede modificar algunos artículos existentes pero no agregar nuevos productos al pedido actual. Se desea permitir agregar artículos al mismo pedido, respetando estados permitidos, seguridad, disponibilidad e idempotencia.
4. **Toast en Admin:** el contador de pedidos activos se actualiza cuando entra un pedido, pero no se muestra toast. Se desea notificación visual para pedidos nuevos sin duplicados ni notificaciones durante la carga inicial.
5. **Error de red en contador:** se observó `TypeError: Failed to fetch` en `apps/admin/src/lib/api-client.ts` durante `orders.service.ts` / `use-active-orders-count.ts`. Diagnosticar URL base, disponibilidad API, CORS, esquema HTTP/HTTPS y configuración de entorno. No esconderlo devolviendo una lista vacía.
6. **Impresión de comandas:** se reportó que aparecen botones inferiores y que se imprime como una captura limitada. Investigar mecanismo actual y generar una impresión real del contenido de la comanda, ocultando controles solo durante impresión.
7. **Exportación CSV:** se reportó que los datos salen desordenados. Revisar orden de columnas/filas, filtros, escape CSV, UTF-8, tildes y compatibilidad con Excel.
8. **Presentación/contactos del restaurante:** se solicitó priorizar WhatsApp como acción principal y dejar llamada telefónica como acción secundaria utilizando el teléfono principal configurado.
9. **Push al cliente:** se solicitó estudiar notificaciones de cambios de pedido incluso cuando el cliente cierra la página o bloquea el teléfono. Esto requiere Web Push real (Service Worker, Push API, suscripciones, VAPID y envío backend), permiso explícito del cliente y fallback a seguimiento/Realtime. No confundirlo con un toast o con `Notification API` ejecutada únicamente mientras la página está abierta.

## 8. Decisiones de producto y UX

- Food360 debe mantener una experiencia clara, rápida y usable para restaurantes y clientes.
- Conservar el sistema visual, componentes, tokens, patrones responsive y convenciones existentes. No rediseñar una sección completa sin que la tarea lo requiera.
- Revisar desktop y móvil cuando un cambio afecte flujos públicos o administrativos.
- Priorizar consistencia entre Admin y Client en datos y contratos, aunque cada interfaz mantenga necesidades de UX distintas.
- Evitar elementos visuales o acciones que no tengan funcionalidad real.
- En flujos de cliente, minimizar pasos y preservar el contexto de restaurante/mesa/pedido.

## 9. Reglas específicas para cambios de base de datos

El propietario del proyecto prefiere ejecutar manualmente los cambios SQL en Supabase después de revisar el contenido.

Por tanto:

1. El agente puede inspeccionar migraciones, tipos generados, SQL del repositorio y, si está conectado, consultar esquema remoto en modo de solo lectura.
2. El agente puede preparar una nueva migración SQL completa y documentar su orden de aplicación.
3. El agente no debe ejecutar `db push`, `apply_migration`, SQL de escritura, resets, drops, truncates ni modificaciones remotas por su cuenta.
4. El agente debe indicar si el SQL es idempotente, sus precondiciones, objetos afectados y posibles riesgos.
5. Antes de proponer cambios a RPC, obtener la definición desplegada completa y comparar con el archivo local/migración correspondiente.
6. No asumir que staging y producción tienen el mismo esquema ni los mismos datos.
7. No usar datos de prueba como si fueran datos comerciales reales.

## 10. Cómo debe trabajar un asistente en este repositorio

Al iniciar una tarea:

1. Leer este documento y `AGENTS.md`.
2. Inspeccionar el estado actual de Git antes de editar. No sobrescribir cambios locales preexistentes.
3. Revisar `README`, `package.json`, scripts, workspace, configuración y archivos relacionados con la tarea.
4. Buscar los consumidores reales de cada servicio/tipo/componente; no limitarse a los archivos sugeridos en el prompt.
5. Reconstruir el flujo de datos y autorización de punta a punta.
6. Consultar Supabase solo si es necesario y solo mediante una conexión autorizada de lectura, preferiblemente staging.
7. Separar cambios de código de cambios SQL y de configuración externa.
8. Implementar la tarea completa dentro del alcance; no detenerse después de una auditoría salvo que el usuario solicite auditoría solamente.
9. Ejecutar typecheck, lint, tests y build apropiados según los scripts que realmente existan.
10. Entregar resumen de causa, archivos cambiados, verificaciones ejecutadas y pendientes reales.

### Formato de trabajo recomendado

- Para incidencias: reproducir/seguir el flujo, identificar causa raíz, corregir y probar.
- Para funcionalidades grandes: dividir en fases implementables, sin dejar el trabajo en una propuesta si el usuario pidió implementación.
- Si algo depende de SQL: completar todo el código posible, preparar la migración y especificar qué debe ejecutar el propietario.
- Si falta información remota: consultar solo lo mínimo necesario o pedir un dump/schema export; no inventar el dato.

## 11. Datos y secretos

Nunca incluir en este archivo, en prompts, commits o reportes:

- Contraseñas PostgreSQL.
- `service_role` keys.
- Tokens personales de Supabase.
- VAPID private keys.
- Credenciales de producción.
- Tokens de clientes, hashes de seguimiento o datos personales reales.

Usar `.env.example` con nombres y valores placeholder. Los secretos reales deben permanecer en el gestor de secretos/variables de entorno.

## 12. Primera tarea de incorporación para un nuevo agente

Antes de implementar cualquier nueva funcionalidad, el agente debe hacer una inspección inicial del repositorio y devolver un mapa breve y verificable de:

- aplicaciones, paquetes y herramientas;
- flujo Admin → API → Supabase;
- flujo Client → API → Supabase;
- autenticación, roles, tenant y RLS;
- tablas relevantes y RPC actuales;
- sistema visual y componentes compartidos;
- scripts de verificación;
- discrepancias entre este documento, el repositorio y el esquema remoto.

Esta inspección inicial no autoriza cambios en base de datos ni operaciones destructivas. Una vez completado el mapa, debe quedar listo para abordar la incidencia o funcionalidad que indique el propietario.
