# 70 · Codex por `codex app-server`

**Propuesta, pendiente de decisión. Nada construido.** Escrita el 2026-12-31. Es la segunda propuesta del análisis de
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
  (31 CA13). Que `untrusted` pida permiso antes de cada edición se comprueba en la P0.
- **CX5 · Las herramientas de Piopio, por MCP como hoy.** El mismo `tool-server.ts` por dirección, pasado en el
  `config` de `thread/start` (`mcp_servers.piopio.url`). Así sigue habiendo un solo catálogo (31 CA11). La P0 comprueba
  que esa forma funciona. app-server también tiene herramientas del cliente (`item/tool/call`): quedan como alternativa
  si la otra falla.
- **CX6 · Lo que Piopio añade a las instrucciones** va en `developerInstructions` (hoy, `systemPrompt` de ACP en modo
  añadir).
- **CX7 · La lista de pasos sale de `turn/plan/updated`.** Se quita el `CODEX_CONFIG` con `update_plan` que hoy hace
  falta para tenerla.
- **CX8 · Cuánto queda del plan, como en la spec 67.** `account/rateLimits/read` al detectar y como mucho cada 5 minutos
  (QP3), y `account/rateLimits/updated` durante los turnos, sin coste. Se traduce a las mismas `PlanWindow` (QP4): la
  ventana de 300 minutos es la sesión, la de 10.080 la semana, y en los planes Free y Go la principal es mensual. Solo el
  cubo `codex` da las ventanas generales; los de un modelo concreto, su semana con el nombre del modelo. Llega a la app
  con `providers.plan`, y Settings, el selector, el aviso del 90 % y Overview ya sirven para cualquier agente
  (`PlanWords`). QP7 también: un plan lleno salta al siguiente de la lista sin gastar un turno. Los créditos de reinicio
  se ven pero no se canjean desde Piopio.
- **CX9 · ⌥↩ con `turn/steer`.** El mensaje va con `expectedTurnId` (el turno en marcha) y un `clientUserMessageId`
  propio, y aparece en el transcript cuando Codex lo devuelve como `userMessage`. Se quita la espera de 67 MT8. Codex no
  tiene cómo pasar un comando a segundo plano, así que con un comando largo espera a que acabe ese paso; la línea de la
  cola lo dice. Las órdenes con `/` siguen esperando al final del turno.
- **CX10 · Las preguntas de Codex son las de Piopio.** `item/tool/requestUserInput` va al tray como las de Claude Code.
  Una que no bloquea se puede contestar o descartar mientras Codex sigue.
- **CX11 · Títulos y sugerencias de Codex mismo (CA5).** Con un hilo `ephemeral` en el modelo más pequeño de la cuenta,
  como Claude Code con su consulta suelta. Un Mac con solo Codex deja de necesitar otro proveedor para eso.
- **CX12 · Reabrir y borrar.** `thread/resume` con `excludeTurns` (Piopio ya tiene el transcript) y el modelo guardado en
  la misma llamada, sin el aviso del modelo por defecto. Borrar una conversación usa `thread/delete`.
- **CX13 · Detectar sin arrancar nada.** `codex --version`, y después `initialize` y `account/read` sin abrir ningún hilo:
  ni servidores MCP ni hooks (la regla de upcomputer para comprobar el estado). Sustituye a la detección de hoy, que abre
  una sesión de usar y tirar. La P0 comprueba que `initialize` no arranca los servidores MCP del usuario.
- **CX14 · Un solo paquete.** Settings ofrece `npm install -g @openai/codex`, sin `codex-acp`.
- **CX15 · Las conversaciones de ahora siguen.** Si el id de sesión que guardó codex-acp es un hilo que
  `thread/resume` acepta, siguen tal cual. Si no, la siguiente empieza con el resumen de un cambio de agente (62 §5).
  La P0 lo comprueba.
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
| **P0** | Prueba con el Codex real: un hilo con las herramientas de Piopio por `config`; los cuatro modos y si `untrusted` pide permiso antes de editar; `turn/steer` durante un comando largo y cómo vuelve el mensaje; `turn/plan/updated`; una pregunta que no bloquea; un título con un hilo `ephemeral` y lo que gasta; si `thread/resume` acepta un id de codex-acp; si `initialize` arranca servidores MCP. Se graban los mensajes para el falso | Una nota en `docs/research/` con cada respuesta |
| **P1** | `CodexRuntime` con lo de hoy: hilos, turnos, transcript, aprobaciones, modos, instrucciones, herramientas, reabrir y borrar (CX1–CX7, CX12, CX13), y el falso a partir de las grabaciones. Un interruptor oculto (`PIOPIO_CODEX=acp`) vuelve a codex-acp durante una versión | Los tests de Codex que hoy pasan por ACP pasan por app-server, y una conversación real escribe un fichero en Ask tras el permiso |
| **P2** | El plan (CX8), sobre lo de la spec 67 | Settings › Models enseña las ventanas del Codex real, y con el falso al 100 % el mensaje salta al siguiente de la lista |
| **P3** | ⌥↩ y las preguntas (CX9, CX10) | Con el Codex real, un mensaje con ⌥↩ se lee antes de que acabe el turno |
| **P4** | Títulos y sugerencias de Codex (CX11), las conversaciones de antes (CX15) e instalar solo Codex (CX14) | Un Mac con solo Codex pone títulos sin otro proveedor |
| **P5** | Se quitan codex-acp y el interruptor; la guía (`coding-agents.md`) dice lo que cambia para Codex | `corepack pnpm web` pasa |

## 5. Preguntas abiertas

- **¿Un proceso para todo o uno por conversación?** CX2 propone uno solo, porque gasta menos y app-server lleva varios
  hilos. Uno por conversación aísla los fallos, pero arranca un proceso cada vez.
- **¿Deshacer también la conversación?** `thread/revert` quita los turnos desde uno dado. Junto con los checkpoints, Undo
  podría volver atrás en ficheros y en lo que Codex recuerda, en vez de solo avisarle de que los ficheros cambiaron.
- **¿Hasta qué versión mínima?** app-server cambia rápido. Hace falta decidir cada cuánto se regeneran los tipos y qué
  versión se exige.
- **¿Codex en las automatizaciones?** Con el plan a la vista, la parte de UO-3 (62 §6) que dependía de saber cuánto queda
  deja de estar bloqueada para Codex, aunque sigue pendiente su propia decisión.
