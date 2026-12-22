# PioPio · Despliegue en la nube en un clic

**Análisis de producto y experiencia de usuario · 13 de diciembre de 2026**  
Versión del repositorio analizada `fb2a3af` · macOS, Cloudflare y servidores propios

## Resumen ejecutivo

PioPio ya automatiza buena parte del despliegue. La mayor fricción aparece antes de instalar la infraestructura y después de conectarla. El usuario debe conseguir credenciales, elegir una tecnología y averiguar cómo terminar de activar su agente.

**La unidad de éxito es un agente que puede hacer su trabajo con el Mac apagado.** Hoy se puede llegar a «Cloudflare Connected» con cero agentes activos. También es posible mover un agente y descubrir después que ha cambiado de modelo o que algunas automatizaciones se han quedado en pausa.

Priorizaría tres cambios antes de añadir más proveedores.

1. Conservar la intención del usuario desde **Keep it always on** hasta la primera ejecución remota verificada.
2. Sustituir la creación manual de tokens de Cloudflare por autorización en el navegador mediante OAuth.
3. Comprobar las dependencias reales del agente antes de moverlo y resolver las incompatibilidades en el mismo flujo.

El objetivo de **un clic** es realista cuando ya existe un destino autorizado, el agente es compatible y no se introducen nuevos costes ni permisos. En la primera instalación, el objetivo es que el usuario solo tenga que elegir destino, autorizarlo y resolver las decisiones que realmente le afectan.

## 1. Estado actual

| Modalidad | Recorrido actual | Simplicidad estimada |
|---|---|---:|
| Cloudflare | Crear un API token, pegarlo y conectar | 6/10 |
| Worker de Cloudflare existente | Introducir URL y token de propietario | 5/10 |
| Servidor propio mediante SSH | Introducir dirección, comprobar e instalar | 8/10 |
| Servidor propio mediante Docker | Ejecutar comando, obtener código y emparejar | 4/10 |
| Alquilar servidor en Hetzner | Crear token, seleccionar máquina y región, alquilar | 6/10 |

Las puntuaciones son una valoración heurística para usuarios que no administran infraestructura habitualmente. No se han medido en estudios con usuarios. La puntuación de SSH presupone que el acceso por clave ya funciona.

### Qué conservaría

- Despliegue del Worker desde la aplicación, generación de credenciales internas y creación del subdominio de workers.dev cuando falta.
- Instalación automatizada por SSH en Linux y macOS y aprovisionamiento desde Hetzner.
- Actualización del servidor, copias de seguridad y restauración desde la aplicación.
- Movimiento de agentes y conversaciones entre el Mac y el destino remoto, con posibilidad de volver.
- Mac Bridge para acceder a las aplicaciones Apple mientras el Mac esté disponible.
- Propiedad de la cuenta y de la infraestructura en manos del usuario.

Estas capacidades encajan con los principios de PioPio de ejecución local por defecto, privacidad, portabilidad y libertad de proveedor.

## 2. La experiencia empieza con una intención

El usuario puede querer recibir respuestas por Telegram en cualquier momento, dejar una investigación programada para la mañana siguiente, ejecutar tareas en un servidor doméstico o continuar una sesión de desarrollo desde otra máquina. Cada intención tiene requisitos distintos.

### Recorrido actual

En [AgentViews.swift](../apps/mac/App/Piopio/AgentViews.swift), si no existe una nube conectada, **Keep it always on** abre un aviso que lleva a Settings. El diálogo de [SettingsView.swift](../apps/mac/App/Piopio/SettingsView.swift) conecta la infraestructura y se cierra. El usuario debe recuperar el contexto del agente por su cuenta.

~~~mermaid
flowchart TD
    A["Keep it always on"] --> B{"¿Hay una nube conectada?"}
    B -->|Sí| C["Confirmar movimiento"]
    B -->|No| D["Abrir Settings → Cloud → Connect"]
    D --> E{"Elegir infraestructura"}
    E --> F["Cloudflare · Crear token"]
    E --> G["Servidor · SSH, Docker o Hetzner"]
    F --> H["Conectar infraestructura"]
    G --> H
    H --> I["Volver al agente"]
    I --> J["Repetir Keep it always on"]
    J --> C
    C --> K["Agente en la nube"]
~~~

En la aplicación revisada, Cloudflare aparecía conectado y sin agentes. El mensaje de Settings decía literalmente lo siguiente.

> No agents there yet. Open an agent's info panel and choose Keep it always on.

El producto conoce el estado y podría ofrecer una acción directa. Si el usuario llega desde un agente, debería retomar su activación. Si empezó desde Settings, podría ver **Choose an agent** con una lista de agentes locales.

### Recorrido propuesto

~~~mermaid
flowchart TD
    A["Keep Pinpin always on"] --> B{"¿Destino autorizado?"}
    B -->|Sí| C["Comprobar compatibilidad"]
    B -->|No| D["Elegir destino"]
    D --> E["Autorizar proveedor o emparejar"]
    E --> C
    C --> F{"¿Hay decisiones pendientes?"}
    F -->|Sí| G["Resolver incompatibilidades o aprobar coste"]
    G --> H["Activar Pinpin"]
    F -->|No| H
    H --> I["Verificar funcionamiento remoto"]
    I --> J{"¿Funciona?"}
    J -->|Sí| K["Pinpin is always on"]
    J -->|No| L["Explicar el fallo y ofrecer recuperación"]
~~~

Conservar el agente de origen durante todo el flujo, incluso si se abre el navegador o se cierra el diálogo. Comprobar las dependencias conocidas antes de crear recursos facturables. Reservar Settings para administración, actualizaciones, copias de seguridad y desconexión.

La creación de agentes y los menús de conversaciones y proyectos también deberían reutilizar este flujo. Hoy algunas opciones solo aparecen cuando ya hay conexión. Véanse [StartView.swift](../apps/mac/App/Piopio/StartView.swift) y [MainSidebar.swift](../apps/mac/App/Piopio/MainSidebar.swift).

## 3. Cloudflare · Eliminar la gestión manual de tokens

Hoy el usuario debe abrir Cloudflare, registrarse o iniciar sesión, encontrar la gestión de tokens, seleccionar la plantilla **Edit Cloudflare Workers**, crear y copiar el token, regresar a PioPio, pegarlo, elegir cuenta si hay varias y conectar.

A partir de ahí el engine ya automatiza gran parte del proceso. [cloud.ts](../packages/engine/src/cloud.ts) gestiona cuentas y credenciales. [cloud-deploy.ts](../packages/engine/src/cloud-deploy.ts) prepara y despliega el Worker, aplica migraciones, configura secretos, habilita el acceso y comprueba la salud del servicio.

### Propuesta de interfaz

> **Cloudflare**  
> Keep your agents running even when your Mac is off.
>
> - No server to maintain
> - Runs in your own Cloudflare account
> - Your conversations and memory stay in your account
>
> **Continue with Cloudflare ↗**  
> Already have an API token?

1. El usuario pulsa **Continue with Cloudflare**.
2. Autoriza PioPio en el navegador y elige la cuenta cuando corresponda.
3. La aplicación retoma la activación del agente.
4. PioPio despliega, empareja y verifica el destino automáticamente.

Cloudflare [anunció los clientes OAuth autogestionados](https://developers.cloudflare.com/changelog/post/2026-06-03-public-oauth-clients/) el 3 de junio de 2026. Su [documentación de registro de clientes](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/) contempla PKCE para aplicaciones de escritorio sin distribuir un secreto estático. Para admitir usuarios externos hay que completar los requisitos del cliente público y verificar el dominio.

Antes de comprometer la entrega, validaría el recorrido con una cuenta nueva y otra existente. La prueba debe cubrir permisos para enumerar cuentas, desplegar y actualizar el Worker, configurar secretos y subdominio, aplicar migraciones y utilizar los recursos adicionales de PioPio. También debe cubrir renovación, revocación y recuperación de la autorización. La disponibilidad de OAuth por sí sola no demuestra que todos esos pasos estén cubiertos.

Mantendría **Use API token** y **Connect existing Worker** en opciones avanzadas. La segunda ruta debe explicar que la aplicación no puede actualizar por sí sola un Worker conectado únicamente mediante URL y token de propietario.

El botón oficial [Deploy to Cloudflare](https://developers.cloudflare.com/workers/platform/deploy-buttons/) es una opción complementaria para la web y el README. Dentro de la app elegiría OAuth para conservar el contexto y automatizar el emparejamiento posterior.

**Objetivo medible** — Cero credenciales copiadas y pegadas en el flujo principal de Cloudflare.

## 4. Elegir destino por sus consecuencias

La interfaz actual muestra Cloudflare y Your own server. Dentro de la segunda opción aparecen A machine I have, One I started y Rent one at Hetzner. Esta organización mezcla proveedores, propiedad de la máquina y métodos de instalación.

### Propuesta de selector

> **Keep Pinpin always on**  
> Choose where Pinpin will run when your Mac is off. You can move it back anytime.

| Opción | Descripción para el usuario | Acción |
|---|---|---|
| Cloudflare | The easiest way to get started. No server to maintain. | Continue |
| My own machine | Use a compatible Mac or Linux server you already own. | Set up |
| Rent a server | Get a dedicated machine in your own account. Choose your monthly budget. | Explore |

**Already have PioPio running somewhere?** Connect an existing installation.  
**Compare capabilities** abre el detalle para quien lo necesite.

### Comparación orientativa de capacidades

| Capacidad | Este Mac | Cloudflare | Servidor propio |
|---|---|---|---|
| Funciona con el Mac principal apagado | No | Sí | Sí, si la máquina sigue encendida |
| Agentes y memoria | Sí | Sí | Sí |
| Automatizaciones programadas | Sí | Sí | Sí |
| Aplicaciones Apple del Mac | Sí | Requiere Mac Bridge y Mac disponible | Requiere Mac Bridge y Mac disponible |
| Archivos locales del Mac | Directo, según permisos | Limitado | Limitado |
| Modelos instalados en el Mac | Según configuración | Sin traslado automático | Sin traslado automático |
| Entorno de desarrollo remoto | Ejecución local | Configuración adicional | Según configuración |
| Mantenimiento | Local | Gestionado por el proveedor | Usuario |
| Control de la máquina | Completo | Limitado | Completo |

La recomendación debería calcularse con las capacidades verificadas del destino y los requisitos del agente. Para Telegram y recordatorios, Cloudflare puede ser la opción más sencilla. Para un agente que necesita archivos de un servidor doméstico, conviene recomendar esa máquina solo si la instalación puede acceder a esos archivos.

La promesa de facilidad para agentes y chats tampoco debe extenderse automáticamente a Build. La [especificación de Cloudflare](spec/30-cloud-target.md) documenta requisitos adicionales para el entorno de desarrollo, incluidos el plan y la configuración de contenedores. Mostrar esas condiciones antes de elegir destino.

## 5. Servidores personales

### SSH para usuarios que ya tienen acceso

La experiencia actual permite introducir un usuario y host o alias, pulsar **Check**, detectar sistema y arquitectura, comprobar Docker en Linux, autorizar su instalación si hace falta y emparejar el servidor.

La principal barrera aparece antes de llegar al formulario. Se necesita acceso por clave y, en Linux, los privilegios indicados por el instalador. Además, el puerto que muestra la interfaz es el de PioPio y puede confundirse con el de SSH.

- Etiquetar el campo como **PioPio port** y ocultarlo en opciones avanzadas cuando sea posible.
- Mostrar el resultado de la comprobación y el cambio que se va a realizar en la máquina.
- Si falta un requisito, ofrecer una acción concreta y permitir volver a comprobarlo sin perder los datos.
- Distinguir entre una máquina accesible desde la red doméstica y una accesible desde fuera de ella.

### Descubrimiento automático mediante Bonjour o mDNS

Detectar en la red local instalaciones de PioPio Server que estén disponibles para emparejar. El descubrimiento no sustituye la autorización.

> **Machines nearby**  
> Antonio’s Mac mini · macOS · **Connect**  
> Home Server · Linux · **Connect**
>
> Can't find your machine? **Set up manually**

El usuario confirma en la máquina o introduce un código temporal. Se eliminan direcciones IP, URLs y puertos del recorrido habitual. Para otras redes o equipos que aún no tienen PioPio instalado, se conservan las vías manuales.

### PioPio Server como aplicación independiente

Una aplicación para un Mac mini podría presentar una única pantalla inicial.

> **Your PioPio Server is ready**  
> Open PioPio on another device and select this Mac.
>
> Pairing code · **K7QF – 2MXP**  
> Waiting for connection…

La base de emparejamiento temporal ya existe. Las siguientes son propuestas de distribución, pendientes de validación por plataforma.

| Plataforma | Distribución propuesta |
|---|---|
| macOS | PioPio Server.app |
| Linux | Instalador y servicio del sistema |
| Docker | Imagen oficial versionada |
| Synology | Plantilla para Container Manager |
| Unraid | Plantilla de aplicación |
| Raspberry Pi | Imagen ARM64 tras validar recursos, arquitectura y funciones |

### Docker necesita una corrección inmediata

El botón **Copy** de [SettingsView.swift](../apps/mac/App/Piopio/SettingsView.swift) ofrece un comando con el fragmento `PIOPIO_PUBLIC_HOST=<its address> piopio-server`. El marcador requiere edición manual y puede producir un error si se pega literalmente. La imagen corta presupone que está disponible en la máquina.

La [especificación del servidor, apartado «The image, built»](spec/33-piopio-server.md) documenta una imagen construida y probada localmente, pendiente de publicación en GHCR en el momento del análisis. [rent.ts](../packages/engine/src/host/rent.ts) utiliza por defecto la referencia de GHCR para el aprovisionamiento. La disponibilidad pública actual no se verificó contra el registro.

**Antes de lanzar**, probar en una máquina limpia que las imágenes correspondientes a la versión de la app se pueden descargar y ejecutar en las arquitecturas soportadas. Esta dependencia afecta también a la instalación automática en Linux y Hetzner.

El nuevo flujo pediría primero la dirección, generaría un comando válido y personalizado con la imagen publicada, esperaría a que apareciese el servidor y solicitaría el código. El usuario no debería modificar el comando.

## 6. Hetzner · Elegir capacidad y aprobar el gasto

La aplicación permite crear un token de lectura y escritura, consultar tamaños y regiones, visualizar precios cuando están disponibles y alquilar una máquina. Falta acompañar la decisión de compra.

> **Get your own server**  
> PioPio will create and configure a server in your Hetzner account.
>
> **Standard · Recommended for your agents**  
> Suitable for scheduled tasks, messaging and everyday agents.
>
> 2 CPUs · 4 GB RAM · Germany  
> Estimated monthly cost shown here
>
> **Create server** · Customize configuration

El ejemplo de hardware es ilustrativo. Tamaño, arquitectura, ubicación y coste deben proceder del catálogo actual y de los requisitos de las tareas. Mostrar la estimación y confirmar expresamente la contratación antes de crear la máquina.

Automatizaría la selección inicial, almacenamiento persistente, reinicio, conectividad, verificación y recuperación. Mantendría disponibles los controles de personalización y eliminación.

### P0 de confianza y facturación

El método `rent()` de [cloud.ts](../packages/engine/src/cloud.ts) crea la máquina y después guarda el token de Hetzner, antes de entrar en el bloque que gestiona los fallos de emparejamiento. Si falla el guardado, puede quedar una máquina creada sin completar el proceso.

Si falla el emparejamiento, el código intenta eliminar la máquina, ignora el posible fallo de eliminación y afirma que se ha borrado y que no se factura. Esa garantía excede la evidencia disponible.

**Corrección propuesta**

1. Validar que se pueden conservar las credenciales antes de contratar.
2. Registrar la operación y el identificador de máquina en cuanto se conozca. Permitir recuperar operaciones interrumpidas sin duplicar recursos.
3. Confirmar con el proveedor el resultado de la eliminación. Distinguir eliminación, coste ya incurrido y facturación futura.
4. Si el resultado queda sin confirmar, mantener visible el recurso y ofrecer recuperación, reintento y acceso a la consola.

| Estado confirmado | Mensaje propuesto |
|---|---|
| Instalado y emparejado | Server created successfully. |
| Falló la instalación y se verificó el borrado | Setup failed. Server deletion confirmed. |
| No se pudo confirmar el borrado | Setup failed. We couldn't confirm server deletion. Review in Hetzner. |

Diferenciar siempre **Disconnect**, que desvincula el cliente, de **Remove**, que puede eliminar la instalación y sus datos. Explicar qué seguirá ejecutándose o facturándose antes de confirmar.

## 7. Comprobar la compatibilidad antes del movimiento

Un agente local puede depender de una suscripción, un modelo instalado en el Mac, aplicaciones conectadas, carpetas, Mail, Calendar, Notes, MCP, Telegram o automatizaciones programadas.

### Comportamiento observado en el código

- En [agents.ts](../packages/engine/src/sessions/agents.ts), `moveUp()` elige una alternativa para el modelo predeterminado si su proveedor no es OpenRouter. Comunica el cambio al finalizar y puede guardar el nuevo modelo en la definición local.
- Las automatizaciones horarias, recordatorios, memoria compatible y Telegram pueden acompañar al agente. Los disparadores locales que no se trasladan quedan aparcados. El aviso general de la aplicación no enumera las dependencias concretas del agente.
- La configuración automática del Worker requiere una clave de OpenRouter. Si falta, el usuario puede descubrirlo después de haber gestionado el token de Cloudflare.
- En `pair()` de [cloud.ts](../packages/engine/src/cloud.ts), un fallo al transferir la clave del modelo al servidor puede quedar únicamente en el registro mientras el emparejamiento devuelve éxito.
- Las aplicaciones conectadas en Cloudflare requieren su propia autorización. Las aplicaciones Apple mediante el Bridge requieren que el Mac esté disponible.

### Propuesta de revisión contextual

Ejemplo ilustrativo de diseño. No representa una auditoría de las dependencias reales de Pinpin.

> **Keep Pinpin always on**  
> Cloudflare · Your account
>
> ✓ Instructions and memory  
> ✓ Telegram  
> ✓ Daily research at 8:00 AM  
> ✓ Web browsing  
> ✓ Claude Sonnet via OpenRouter
>
> **Needs your attention**
>
> - Apple Notes requires your Mac to be online.
> - Gmail needs to be connected again. **Connect**
> - One folder automation will be paused. **Review**
>
> **Activate Pinpin** · Cancel

| Estado | Comportamiento |
|---|---|
| Ready | Se mueve automáticamente |
| Needs setup | Se resuelve dentro del flujo |
| Requires this Mac | Funciona mediante el Bridge mientras el Mac esté disponible |
| Incompatible | Requiere una alternativa o aceptación explícita de la limitación |

Si todo es compatible, evitar una pantalla adicional. Si cambia el modelo, su proveedor, el coste o el destino de credenciales y datos, explicarlo antes de trasladarlos. Conservar la configuración original para facilitar el regreso al Mac.

Si una función imprescindible deja de estar disponible, advertirlo antes de activar. Por ejemplo, si el agente existe para vigilar una carpeta local y ese disparador va a quedar en pausa, recomendar un destino o una configuración que permita cumplir la tarea.

## 8. Progreso, cancelación y recuperación

Hoy aparecen mensajes generales como «Setting up your cloud…», «Installing, a minute or two…» o «Pairing…». El engine ya permite emitir información de progreso en varias operaciones, pero los [handlers de nube](../packages/engine/src/handlers/cloud.ts) no trasladan ese detalle a la interfaz.

El botón **Cancel** puede cerrar el diálogo durante el trabajo sin garantizar que se detenga la operación remota. El usuario necesita saber qué sigue ocurriendo.

> **Setting up your cloud**  
> Cloudflare
>
> ✓ Account connected  
> ✓ Requirements checked  
> ✓ PioPio deployed  
> ✓ Model configured  
> ● Moving Pinpin…  
> ○ Testing your agent
>
> You can keep using PioPio. We'll let you know when it's ready.
>
> **Continue in background**

Implementar una operación persistente en el engine. Guardar fase, destino, agente, recursos creados y acciones disponibles, sin incluir secretos en el historial. Recuperar el estado al reabrir la app. Separar **Continue in background** de **Cancel setup** y explicar las consecuencias de cancelar después de crear recursos.

| Fallo | Recuperación esperada |
|---|---|
| Autorización caducada | Reconnect |
| Falta una clave de modelo | Configure model |
| Instalación incompleta | Resume installation |
| Servidor todavía arrancando | Continue waiting |
| Worker desplegado sin respuesta | Retry connection |
| Movimiento del agente fallido | Retry moving agent |
| Recurso creado sin conexión confirmada | Recover or remove resource |

Cada reintento debe reutilizar los recursos existentes cuando corresponda. Si el destino sigue sin poder ejecutar la tarea, dejar claro dónde permanece activo el agente y evitar que las automatizaciones se ejecuten por duplicado.

## 9. Qué significa «Always on»

En la aplicación, al pulsar **Keep it always on** en Pinpin, se muestra una confirmación general sobre lo que se mueve y lo que queda en el Mac. La convertiría en información específica del agente y comprobaría el resultado después de la activación.

> **Pinpin is always on**  
> Running in your Cloudflare account.
>
> You can close your Mac. Pinpin will keep answering messages and running its scheduled tasks.

| Indicador | Ejemplo ilustrativo |
|---|---|
| Status | Healthy |
| Last check | Just now |
| Next scheduled task | Tomorrow at 8:00 |
| Telegram | Connected |
| Model | Claude Sonnet |

**Test agent** · **Manage**

La verificación debe distinguir entre conectividad del servidor, autenticación, modelo disponible, tareas registradas y ejecución funcional. Una comprobación HTTP correcta solo valida una parte. Si una prueba completa consume saldo o envía mensajes externos, explicar el alcance y solicitar la autorización correspondiente. No marcar como probado lo que no se haya verificado.

| Estado del agente | Indicador propuesto |
|---|---|
| Ejecución local | This Mac |
| Ejecución remota verificada | Always on |
| Algunas funciones dependen del Mac | Always on · Limited |
| Destino no disponible | Offline |
| Despliegue en curso | Setting up |
| Requiere intervención | Action needed |

El estado debe estar visible en el propio agente. Desde ahí se debería poder consultar la última comprobación, resolver la dependencia afectada o elegir **Bring it back to this Mac**.

## 10. Arquitectura futura · Entornos de ejecución

Actualmente el modelo gira alrededor de una configuración de nube activa, con diferencias entre Cloudflare y Server. Se refleja en CloudStatus, CloudLink y las condiciones cloudConnected y cloudIsServer de [EngineController.swift](../apps/mac/App/Piopio/EngineController.swift).

A medio plazo, modelaría cada destino como un entorno de ejecución con identidad, nombre, estado, capacidades, modelos, aplicaciones conectadas, coste estimado cuando esté disponible, versión, mecanismo de actualización y opciones de recuperación.

Cada agente o conversación tendría un entorno asignado. Ejemplo de una posible configuración futura.

| Agente | Running on |
|---|---|
| Pinpin | Cloudflare |
| Personal assistant | Home server |
| Coding agent | This Mac |
| Research agent | Hetzner |

Inicialmente mantendría un único destino remoto predeterminado y dos acciones principales, **This Mac** y **Always on**. Prepararía la representación interna de los destinos para admitir varios sin tener que rediseñar todo el producto. La gestión multidestino puede esperar a que el primer despliegue sea fiable.

## 11. Priorización y entregas

El esfuerzo es relativo y requiere estimación del equipo. P0 identifica problemas que resolvería antes de promocionar el recorrido afectado como listo para usuarios externos.

| Prioridad | Oportunidad | Impacto | Esfuerzo relativo |
|---|---|---|---|
| P0 | Verificar publicación y disponibilidad de la imagen del servidor | Crítico | Bajo |
| P0 | Garantizar recuperación y eliminación verificable de recursos facturables | Crítico | Medio |
| P0 | Comprobar modelo y dependencias antes de mover un agente | Muy alto | Medio |
| P0 | Mantener el contexto del agente durante la configuración | Muy alto | Bajo |
| P1 | OAuth de Cloudflare | Muy alto | Medio |
| P1 | Rediseñar selección del destino | Alto | Bajo |
| P1 | Progreso real y operaciones recuperables | Muy alto | Medio-alto |
| P1 | Verificación funcional después del despliegue | Muy alto | Medio |
| P1 | Comando Docker personalizado y ejecutable | Alto | Bajo |
| P1 | Selección recomendada de máquina y región | Alto | Bajo |
| P2 | Descubrimiento automático de servidores | Alto | Medio |
| P2 | PioPio Server.app | Alto | Medio |
| P2 | Varios entornos simultáneos | Estratégico | Alto |
| P3 | Nuevos proveedores de infraestructura | Medio | Medio-alto |

### Entrega 1 · Always on

Activación desde el agente, continuidad del flujo, OAuth de Cloudflare, comprobación de compatibilidad, verificación funcional y recuperación de errores. Resolver los P0 de los recorridos que se ofrezcan en esta entrega.

**Criterio de aceptación** — Un usuario con una cuenta compatible puede activar un agente desde su ficha sin buscar tokens, navegar por Settings ni repetir la acción. Un segundo agente compatible se activa en un clic.

### Entrega 2 · Run it anywhere

Servidores personales, Docker simplificado, descubrimiento automático, instalador independiente y Hetzner con una configuración recomendada.

**Criterio de aceptación** — Una instalación existente se puede emparejar sin escribir una URL en la red local. Una instalación nueva tiene una ruta de recuperación si se interrumpe el proceso y cualquier recurso facturable queda identificado.

### Entrega 3 · Your infrastructure

Múltiples destinos simultáneos, migración entre entornos, gestión centralizada de capacidades y costes y nuevos proveedores elegidos por demanda.

**Criterio de aceptación** — El usuario sabe dónde se ejecuta cada agente, qué funciones dependen de esa ubicación y cómo volver al Mac sin perder la configuración original.

## 12. Métricas de éxito

La métrica principal propuesta es **Time to First Successful Remote Run**. Mide desde la intención de activar la ejecución remota hasta la primera ejecución verificada en destino.

Los valores siguientes son objetivos iniciales pendientes de una línea base real.

| Métrica | Objetivo |
|---|---:|
| Activar un agente compatible con infraestructura conectada | 1 clic |
| Configurar Cloudflare con cuenta existente | < 2 min |
| Instalar en servidor propio preparado para SSH | < 3 min |
| Aprovisionar un servidor nuevo | < 5 min |
| Credenciales copiadas y pegadas en el flujo principal de Cloudflare | 0 |
| Usuarios que necesitan documentación para configurar Cloudflare | < 5 % |
| Despliegues completados al primer intento | > 95 % |
| Recursos facturables huérfanos | 0 |
| Cambios de modelo sin conocimiento del usuario | 0 |

Separar primera instalación de activaciones posteriores y segmentar por destino. Medir tanto el tiempo total percibido como el tiempo empleado en pasos externos, incluidos registro y verificaciones de identidad del proveedor. Registrar dónde se abandona el recorrido y distinguir conexión de infraestructura, movimiento del agente y primera ejecución correcta.

## Recomendación final

> **Local by default. Always on when you need it.**  
> Run on your Mac, your own server, or your cloud. Move anytime.

Organizar la experiencia alrededor de tres acciones.

- **Keep it always on**
- **Choose where it runs**
- **Bring it back to this Mac**

Empezaría por la activación contextual, OAuth de Cloudflare y la comprobación de compatibilidad. Son los cambios que más pueden transformar la experiencia aprovechando el trabajo técnico existente.

## Alcance y límites de la revisión

- **Aplicación nativa**. Se revisó Settings con Cloudflare ya conectado y sin agentes desplegados. Se abrió la confirmación de Pinpin y se canceló antes de moverlo.
- **Código y especificaciones**. Se reconstruyeron los recorridos de primera instalación, Docker, SSH, Hetzner y movimiento de agentes a partir del código Swift, el engine y las especificaciones del repositorio. La aplicación instalada y el código analizado pueden corresponder a compilaciones distintas.
- **Pruebas**. Pasaron las nueve pruebas de [deploy.test.ts](../packages/cloud/test/deploy.test.ts) contra una API simulada. Las pruebas de integración de cloud-setup, server y server-upkeep quedaron bloqueadas por permisos del entorno al abrir sockets locales (EPERM).
- **Sin cambios operativos**. No se contrataron máquinas, desplegaron recursos reales, transfirieron credenciales ni movieron agentes. Las pantallas propuestas, ejemplos de hardware, puntuaciones y objetivos de tiempo son orientativos.
