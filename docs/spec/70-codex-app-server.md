# 70 · Codex por `codex app-server`

**En construcción: de la P0 a la P4 se hicieron el 2026-12-31 (§6). La P5 no se hace: codex-acp se queda como vuelta atrás (decidido por el usuario el 2026-12-31). La P0 ([nota](../research/codex-app-server-p0-2026-12-31.md)).** Escrita el 2026-12-31. Es la segunda propuesta del análisis de
[upcomputer](https://github.com/krl-gr/upcomputer) que dio lugar a la [spec 67](67-claude-code-plan-and-steering.md), y
cierra lo que esta dejó fuera para Codex (QP8, MT8). T3 Code y upcomputer hablan con Codex así desde el principio.

**En una línea:** Piopio deja de usar `codex-acp`, un adaptador de terceros sobre ACP, y le habla a Codex con su
protocolo propio, `codex app-server`. Con eso Codex gana lo que la spec 67 le dio a Claude Code (cuánto queda del plan y
mensajes a mitad de turno) y deja de romperse cada vez que el adaptador cambia de forma. Antigravity sigue por ACP.

## 1. Lo que hay hoy

Codex corre como un agente ACP más (`acp.ts`, `runtimes/acp.ts`): Piopio arranca `codex-acp` (2.7), que a su vez maneja
Codex (0.170 en este Mac). Funciona, pero la mitad del trabajo con Codex ha sido seguirle el paso al adaptador:

- **Las formas cambian sin aviso.** Codex 0.170 con codex-acp 2.7 pasó a mandar las llamadas MCP como `execute` con
  `rawInput: { server, tool, arguments }`, y cada herramienta de Piopio pedía permiso como "Run a command" (31 §10, "The
  agents changed shape"). Después hizo falta separar mensajes, recibos y comandos que siguen corriendo (f6987d1d), y
  activar su herramienta de plan a mano con `CODEX_CONFIG` para tener la lista de pasos (70512184).
- **No dice cuánto queda del plan.** Por ACP no hay manera de pedirlo; la spec 67 lo dejó fuera (QP8).
- **No lee nada a mitad de turno.** ACP no tiene `steer`: con Codex, ⌥↩ espera al final del turno y la cola lo dice
  (67 MT8).
- **Títulos y sugerencias de otro proveedor.** ACP no tiene preguntas sueltas, así que salen de otro proveedor o del
  modelo de Apple (31 §9, la excepción a CA5).
- **Reabrir una sesión** repite su historia (`session/load`), que Piopio ignora, y Codex avisa de que vuelve a su modelo
  por defecto antes de que Piopio ponga el guardado.
- **Dos paquetes que instalar:** `@openai/codex` y `@agentclientprotocol/codex-acp`.

## 2. Lo que da `codex app-server` (comprobado el 2026-12-31 con Codex 0.170)

`codex app-server` habla JSON-RPC por stdio, una línea por mensaje. Está marcado como experimental, y
`codex app-server generate-ts --out <dir>` genera sus tipos para cada versión (98 ficheros en 0.170).

| Para | Métodos |
|---|---|
| Conversaciones | `thread/start`, `thread/resume` (con `excludeTurns`), `thread/delete`, `thread/fork`, `thread/revert` (`beforeTurnId`), `thread/compact/start`; `thread/start` acepta `ephemeral` |
| Turnos | `turn/start`, **`turn/steer`** (con `expectedTurnId`), `turn/interrupt`; `turn/started`, `turn/completed` |
| Lo que pasa en el turno | `item/started`, `item/completed` y sus deltas: `agentMessage`, `reasoning`, `commandExecution` (con su salida), `fileChange` (con su parche), `mcpToolCall`, `webSearch`, `plan`, `imageGeneration`, `subAgentActivity`… |
| Aprobaciones | `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `item/permissions/requestApproval`: aceptar, aceptar para la sesión, rechazar o cancelar |
| Preguntas | `item/tool/requestUserInput`, con `isBlocking`: las que no bloquean dejan a Codex seguir trabajando |
| La lista de pasos | `turn/plan/updated`, sin activar nada a mano |
| Cambios y consumo | `turn/diff/updated`, `thread/tokenUsage/updated` |
| La cuenta y el plan | `account/read` (tipo y plan), **`account/rateLimits/read`** y `account/rateLimits/updated` |
| Modelos | `model/list`, `model/rerouted` |
| Servidores MCP | `mcpServer/startupStatus/updated`, `mcpServer/oauth/login` |
| Instrucciones y modos | `thread/start` con `developerInstructions`, `sandbox` (`read-only`, `workspace-write`, `danger-full-access`), `approvalPolicy` (`untrusted`, `on-request`, `never` o por partes) y `config` |

**Sondeo en vivo, sin turnos y sin gasto** (con la cuenta del usuario): el saludo (`initialize`) tardó 478 ms;
`account/read` dio una cuenta de ChatGPT con plan Plus; `account/rateLimits/read` tardó 442 ms y dio la ventana
principal de 300 minutos y la secundaria de 10.080 (la semana), con porcentaje y reinicio, el cubo `codex` y créditos de
reinicio disponibles; `model/list` dio los ocho modelos de la cuenta.

## 3. Decisiones propuestas

- **CX1 · Codex por app-server; Antigravity y el resto, por ACP.** Un `CodexRuntime` nuevo extiende
  `CodingAgentRuntime`, como `ClaudeCodeRuntime` y `AcpRuntime`. `AcpRuntime` se queda para Antigravity y cualquier
  agente ACP futuro. El proveedor sigue siendo `codex-cli` y las referencias de modelo no cambian.
- **CX2 · Un proceso para todas las conversaciones de Codex.** app-server lleva varios hilos a la vez: un solo
  `codex app-server` por motor, un hilo por conversación, y se apaga cuando no queda ninguna abierta (el tiempo de reposo
  de `runtime.ts`). Si se cae, cada conversación vuelve con `thread/resume` en su siguiente mensaje.
- **CX3 · Tipos generados y fijados.** Los tipos salen de `codex app-server generate-ts` para una versión concreta y se
  guardan en el repositorio. Al detectar Codex, Piopio lee su versión: por debajo de la mínima lo dice en Settings, como
  hace con un agente sin sesión iniciada; por encima, funciona y lo apunta en el registro.
- **CX4 · Los modos, con el sandbox y la política de aprobación de Codex.** Read only: `read-only` y `on-request`, y
  Piopio rechaza escrituras y comandos que no solo leen (60 §11). Ask: `workspace-write` y `untrusted`. Auto-edit:
  `workspace-write` y `on-request`. Full auto: `danger-full-access` y `never`. El toolbar sigue diciendo qué lo guarda
  (31 CA13). Comprobado en la P0 (§3 de la nota): Read only no escribe y Codex lo dice; Ask pide permiso antes del comando
  que escribe; Auto-edit y Full auto escriben sin preguntar.
- **CX5 · Las herramientas de Piopio, por MCP como hoy.** El mismo `tool-server.ts` por dirección, pasado en el
  `config` de `thread/start` (`mcp_servers.piopio.url`). Así sigue habiendo un solo catálogo (31 CA11). Funciona (P0
  §3), y cada llamada llega como `mcpToolCall` con servidor, herramienta y argumentos separados. Codex pide permiso para
  cada herramienta MCP con `mcpServer/elicitation/request` (`codex_approval_kind: "mcp_tool_call"`) salvo en Full auto:
  Piopio acepta las de su servidor sin preguntar, como hoy, y lleva al tray las de los demás.
- **CX6 · Lo que Piopio añade a las instrucciones** va en `developerInstructions` (hoy, `systemPrompt` de ACP en modo
  añadir).
- **CX7 · La lista de pasos sale de `turn/plan/updated`.** Hace falta activar `update_plan`, como hoy, pero en el
  `config` del hilo (`tools.update_plan.enabled`) en vez de en `CODEX_CONFIG` (P0 §5).
- **CX8 · Cuánto queda del plan, como en la spec 67.** `account/rateLimits/read` al detectar y como mucho cada 5 minutos
  (QP3), y `account/rateLimits/updated` durante los turnos, sin coste. Se traduce a las mismas `PlanWindow` (QP4): la
  ventana de 300 minutos es la sesión, la de 10.080 la semana, y en los planes Free y Go la principal es mensual. Solo el
  cubo `codex` da las ventanas generales; los de un modelo concreto, su semana con el nombre del modelo. Llega a la app
  con `providers.plan`, y Settings, el selector, el aviso del 90 % y Overview ya sirven para cualquier agente
  (`PlanWords`). QP7 también: un plan lleno salta al siguiente de la lista sin gastar un turno. Los créditos de reinicio
  se ven pero no se canjean desde Piopio.
- **CX9 · ⌥↩ con `turn/steer`.** El mensaje va con `expectedTurnId` (el turno en marcha) y un `clientUserMessageId`
  propio. Codex lo acepta al momento y lo devuelve enseguida como `userMessage` con ese `clientId`, pero lo lee al acabar
  el paso en marcha: con un `sleep 25`, aceptado a los 8 s y leído a los 31 (P0 §4). Como no se sabe cuándo lo lee, el
  mensaje va al transcript al aceptarlo, que es donde Codex lo pone en su historia, y la línea de la cola ya no
  hace falta. Se quita la espera de 67 MT8. Codex no tiene cómo pasar un comando a segundo plano. Las órdenes con `/`
  siguen esperando al final del turno.
- **CX10 · Las preguntas de Codex, cuando se pueda.** `item/tool/requestUserInput` iría al tray como las de Claude Code.
  Pero en 0.170 Codex solo tiene su herramienta de preguntas en el modo de colaboración "plan", y app-server no tiene
  ninguna petición para cambiar a él (P0 §6). Queda para cuando la tenga; mientras, Piopio responde a la petición
  si llega, pero no la busca.
- **CX11 · Títulos y sugerencias de Codex, solo si no hay otro proveedor (CA5).** Un hilo `ephemeral` en el modelo más
  pequeño de la cuenta da un buen título, pero gasta unos 15.000 tokens de entrada (unos 9.800 de caché) y arranca los
  servidores MCP del usuario (P0 §7). Por eso solo se usa en un Mac sin otro proveedor ni el modelo de Apple, y con los
  servidores apagados uno a uno en el `config` del hilo, con los nombres de `config/read`.
- **CX12 · Reabrir y borrar.** `thread/resume` con `excludeTurns` (Piopio ya tiene el transcript) y el modelo guardado en
  la misma llamada, sin el aviso del modelo por defecto. Borrar una conversación usa `thread/delete`.
- **CX13 · Detectar sin arrancar nada.** `codex --version`, y después `initialize` y `account/read` sin abrir ningún hilo:
  ni servidores MCP ni hooks (la regla de upcomputer para comprobar el estado). Sustituye a la detección de hoy, que abre
  una sesión de usar y tirar. Comprobado: ni `initialize`, ni `account/read`, ni `config/read` arrancan nada; abrir un
  hilo sí arranca los servidores MCP del usuario (P0 §1).
- **CX14 · Un solo paquete.** Settings ofrece `npm install -g @openai/codex`, sin `codex-acp`.
- **CX15 · Las conversaciones de ahora siguen tal cual.** El id de sesión que guarda codex-acp es un hilo que
  `thread/resume` acepta, con su modelo y sus turnos (P0 §2): no hace falta resumen.
- **CX16 · Pruebas con grabaciones reales.** El falso de Codex se escribe a partir de mensajes grabados del Codex real
  (un registro como `PIOPIO_ACP_LOG`), no a mano. Cuando codex-acp cambió de forma, el falso escrito a mano
  (`acp-fake-agent.ts`) siguió pasando los tests y no avisó.

**Fuera de esta spec:** `review/start`, `thread/fork`, los objetivos (`thread/goal/*`, el modo Persistent), la
generación de imágenes, el audio en tiempo real, `command/exec` y canjear créditos de reinicio. `thread/revert` para
deshacer también la conversación, no solo los ficheros, queda como pregunta abierta.

**Los términos (62 §6):** la página de app-server de OpenAI permite seguir a las apps locales y de código abierto que
usan la sesión de Codex, y lo prohíbe para servicios comerciales o alojados. Piopio es local y de código abierto. Piopio
Server (33) corre en el servidor del propio usuario, así que debería entrar en lo mismo, pero conviene releer la página
antes de la P5.

## 4. Fases

| Fase | Qué | Hecho cuando |
|---|---|---|
| **P0** ✓ | Prueba con el Codex real: un hilo con las herramientas de Piopio por `config`; los cuatro modos y si `untrusted` pide permiso antes de editar; `turn/steer` durante un comando largo y cómo vuelve el mensaje; `turn/plan/updated`; una pregunta que no bloquea; un título con un hilo `ephemeral` y lo que gasta; si `thread/resume` acepta un id de codex-acp; si `initialize` arranca servidores MCP. Se graban los mensajes para el falso | Hecho el 2026-12-31: [nota](../research/codex-app-server-p0-2026-12-31.md), con las grabaciones |
| **P1** ✓ | `CodexRuntime` con lo de hoy: hilos, turnos, transcript, aprobaciones, modos, instrucciones, herramientas, reabrir y borrar (CX1–CX7, CX12, CX13), y el falso a partir de las grabaciones. Un interruptor oculto (`PIOPIO_CODEX=acp`) vuelve a codex-acp durante una versión | Los tests de Codex que hoy pasan por ACP pasan por app-server, y una conversación real escribe un fichero en Ask tras el permiso |
| **P2** ✓ | El plan (CX8), sobre lo de la spec 67 | Settings › Models enseña las ventanas del Codex real, y con el falso al 100 % el mensaje salta al siguiente de la lista |
| **P3** ✓ | ⌥↩ (CX9); las preguntas (CX10) esperan a que app-server pueda cambiar al modo "plan" | Con el Codex real, un mensaje enviado con ⌥↩ entra en el turno en marcha y Codex lo lee en su siguiente paso |
| **P4** ✓ | Títulos y sugerencias de Codex en un Mac sin otro proveedor (CX11), con sus servidores MCP apagados, e instalar solo Codex (CX14). Las conversaciones de antes siguen sin hacer nada (CX15) | Un Mac con solo Codex pone títulos sin otro proveedor y sin arrancar servidores MCP |
| **P5** ✗ | No se hace (decidido por el usuario el 2026-12-31): codex-acp y el interruptor `PIOPIO_CODEX=acp` se quedan como vuelta atrás por si app-server fallara | — |

## 5. Preguntas abiertas

- **¿Un proceso para todo o uno por conversación?** CX2 propone uno solo, porque gasta menos y app-server lleva varios
  hilos. Uno por conversación aísla los fallos, pero arranca un proceso cada vez.
- **¿Deshacer también la conversación?** `thread/revert` quita los turnos desde uno dado. Junto con los checkpoints, Undo
  podría volver atrás en ficheros y en lo que Codex recuerda, en vez de solo avisarle de que los ficheros cambiaron.
- **¿Hasta qué versión mínima?** app-server cambia rápido. Hace falta decidir cada cuánto se regeneran los tipos y qué
  versión se exige.
- **¿Cómo enseñar un mensaje aceptado que Codex aún no ha leído?** CX9 lo pone en el transcript al aceptarlo. Otra
  opción es dejarlo como "Steering" hasta el siguiente elemento del turno, aunque eso tampoco dice cuándo lo leyó.
- **¿Codex en las automatizaciones?** Con el plan a la vista, la parte de UO-3 (62 §6) que dependía de saber cuánto queda
  deja de estar bloqueada para Codex, aunque sigue pendiente su propia decisión.

## 6. Lo construido

**P1 (2026-12-31), en el motor:**

- `codex.ts`: `CodexServer`, un `codex app-server` para todas las conversaciones de Codex (CX2). Habla JSON-RPC por
  stdio con la misma conexión que ACP (`AcpConnection`, también con `PIOPIO_ACP_LOG`), reparte notificaciones y
  peticiones por `threadId` y se apaga cuando no queda ningún hilo abierto, tras el mismo tiempo de reposo que una
  conversación (`PIOPIO_AGENT_IDLE_MS`). `CodexAgent` hace de agente en la lista del motor, como `AcpAgent`: detecta con
  `codex --version`, `account/read` y `model/list` sin abrir hilos (CX13), da el plan de la cuenta y los niveles de
  razonamiento de cada modelo, borra con `thread/delete` y responde preguntas sueltas (`models.ping`) con un hilo efímero,
  de solo lectura y con los servidores MCP del usuario apagados por nombre (`config/read`, CX11).
- `runtimes/codex.ts`: `CodexRuntime`, sobre `CodingAgentRuntime`. Abre o reanuda el hilo (CX12, CX15) con el sandbox y
  la política de cada modo (CX4, `CODEX_MODES`), las herramientas de Piopio por `config.mcp_servers.piopio.url` (CX5),
  las instrucciones en `developerInstructions` (CX6) y `update_plan` en el `config` (CX7). El modelo y el esfuerzo van
  con cada `turn/start`; un cambio de modo reanuda el hilo antes del siguiente turno. Traduce los elementos del turno
  (mensajes, razonamiento, comandos con su salida, cambios de fichero, llamadas MCP, búsquedas) al transcript de Piopio,
  y las aprobaciones a la bandeja. Las herramientas de Piopio se aceptan sin preguntar; las de otros servidores MCP, se
  preguntan. Read only rechaza escrituras y deja pasar los comandos que solo leen. `bareCommand` quita el envoltorio
  `/bin/zsh -lc "…"` con el que Codex informa de sus comandos, para que la tarjeta y una regla de "Always" sean del
  comando y no de la shell (visto con el CLI real).
- `PIOPIO_CODEX=acp` vuelve a codex-acp. `sessions.ts` abre `CodexRuntime` para Codex, y las comprobaciones que miraban
  `AcpRuntime` (las aprobaciones y si una conversación cuenta en dólares) lo incluyen.
- `runtimes/codex-fake-server.ts`: el app-server falso, con las formas de las grabaciones de la P0 y los mismos pasos de
  guion que el falso de ACP (`$`, `write:`, `plan:`, `call:`, `serve:`, `limit!`…). Los tests de Codex que pasaban por
  ACP pasan por app-server. Dos se ajustaron: el modo se responde como sandbox y política, y la confusión de una
  herramienta propia con una de Piopio se prueba contra codex-acp, porque app-server da el servidor de cada llamada
  aparte. `codex-app-server.test.ts` añade los modos, Read only, un proceso para dos conversaciones, reanudar tras un
  reinicio con otros ajustes, la lista de pasos y el límite del plan.
- Probado con el Codex real 0.170 (`gpt-6-luna`, esfuerzo bajo): en Ask pidió permiso para el comando, escribió el
  fichero al aceptarlo y, reanudado el hilo tras cerrarlo, recordó lo que había hecho.
- **Diferencias con la propuesta:** los tipos de app-server se escribieron a mano, solo los campos que Piopio lee, en
  vez de generarlos y guardarlos enteros (CX3). Y el comando de instalación ya es solo `npm install -g @openai/codex`
  (CX14, que era de la P4).

**P2 (2026-12-31), el plan de Codex:**

- `plan-windows.ts` traduce lo que dice Codex a `PlanWindow` (`windowsFromCodex`): de `account/rateLimits/read` todos
  sus cubos, y de `account/rateLimits/updated` el que trae. El cubo `codex` es el plan entero: 300 minutos son la
  sesión, una semana la semana y un mes el mes. Otro cubo es la semana de un modelo, con su nombre. `mergeWindows` pone
  una actualización sobre lo que se sabía. `PlanWindow` gana el tipo `monthly`, para los planes Free y Go, y la app lo
  llama "Month".
- `CodexAgent` guarda la última lectura y la vuelve a pedir si tiene más de 5 minutos (QP3). Cada
  `account/rateLimits/updated` de un turno la actualiza sin coste: llega sin `threadId`, como aviso del proceso. Settings
  la recibe en `ProviderInfo.agent.plan`, y la app con `providers.plan` cuando cambia. `fullUntil` hace que un plan lleno
  salte al siguiente modelo de la lista antes de enviar (QP7). La app no ha necesitado cambios: Settings, el selector, el
  aviso del 90 % y Overview ya servían para cualquier agente.
- El falso da su plan con `PIOPIO_FAKE_CODEX_PLAN` y manda `account/rateLimits/updated` tras cada turno, como el real.
  Hay tests de la traducción con las formas grabadas, de la lectura cada 5 minutos y el aviso a la app, y de que con la
  sesión llena el mensaje va a Claude Code sin turno para Codex. En Swift, un test de la ventana mensual.
- Probado con el Codex real: la lectura tardó 1,9 s y dio la sesión y la semana, y la fila de Settings las recibe.
- La guía (`coding-agents.md`, `connect-a-model.md`) dice que Codex también da su plan, y la ventana mensual. La
  captura de Settings con el Codex falso no salió: con el agente ACP falso, el gancho de demo no llega a abrir Settings.
  La fila es la misma vista que la de Claude Code, capturada en la P3 de la spec 67.

**P3 (2026-12-31), ⌥↩ con Codex:**

- `CodexRuntime` implementa `steerable` y `steer` de `CodingAgentRuntime`, así que ⌥↩ y el botón "Send now" de la cola
  le valen a Codex igual que a Claude Code. Con un turno en marcha, el mensaje va con `turn/steer`, el turno en curso
  (`expectedTurnId`) y un id propio (`clientUserMessageId`). Cuando Codex lo devuelve como `userMessage` con ese
  `clientId`, pasa al transcript (`steerRead`), en el punto donde está el turno. Si el turno acabó entre medias, el
  mensaje vuelve a la cola, el primero. Lo aceptado no se puede retirar. Las órdenes con `/` siguen esperando al final
  del turno, con su motivo. Las preguntas (CX10) siguen esperando a que app-server pueda cambiar al modo "plan".
- El falso acepta `turn/steer` y lo devuelve al momento como hace el real, y tiene un paso largo (`wait: <ms>`) al final
  del cual se lee lo enviado. Hay tests de que el mensaje entra en el transcript mientras el turno sigue y Codex lo lee
  en el mismo turno, y de "Send now" frente a una orden con `/`.
- La guía (`coding-agents.md`) dice cómo lee Codex lo enviado con ⌥↩, y que solo Antigravity espera al final del turno.

**P4 (2026-12-31), Codex en un Mac sin otro proveedor:**

- **Lo que cambió del plan:** los títulos de las conversaciones no los escribe ningún modelo. Salen de las primeras
  palabras del primer mensaje (`titleFrom`), así que un Mac con solo Codex ya los tenía. Con lo que decidió el usuario
  (títulos y commits, sin sugerencias), CX11 queda en los mensajes de commit y el título y texto de las pull requests,
  que eran lo que se quedaba sin hacer.
- `ModelHub.utility`: sin proveedor de Piopio conectado, primero el modelo de Apple y después, solo para los trabajos
  `commit_message` y `pull_request` (`CODEX_UTILITY`), Codex. Las sugerencias no, porque llegan tras cada respuesta y
  cada una gasta unos 15.000 tokens del plan. Lo hace `codexUtility`: el modelo más barato de la cuenta
  (`CodexAgent.cheapestModel`, el que Codex describe como asequible o para tareas fáciles), con esfuerzo bajo, las
  instrucciones del trabajo en `developerInstructions` y los servidores MCP del usuario apagados (`CodexAgent.complete`).
  Queda en el registro como uso del plan, sin gasto (31 CA6). El mensaje de commit (`git.message`) y el texto de la pull
  request dicen su trabajo con `purpose`.
- CX14 ya estaba hecho desde la P1. CX15 no necesitó nada.
- Tests en `utility.test.ts`: sin nada más, Codex escribe commits y pull requests en `gpt-6-luna`; las sugerencias y lo
  que no dice su trabajo, no; con el modelo de Apple disponible, va primero.
- Probado con el Codex real: eligió `gpt-6-luna`, escribió un buen mensaje de commit en 4,2 s y gastó unos 18.400 tokens
  de entrada (unos 8.200 de caché) y 17 de salida. Arrancaron dos procesos, los dos del plugin de uso del ordenador de
  ChatGPT; ninguno de los servidores MCP de la configuración del usuario.
- La guía (`connect-a-model.md`) dice qué hace Codex cuando es lo único conectado.

