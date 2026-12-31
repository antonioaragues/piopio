# 67 · Claude Code: cuánto queda del plan, y escribirle mientras trabaja

**Construida el 2026-12-30, de la P0 a la P5 (§6). La prueba de la P0 está en una [nota](../research/claude-code-p0-2026-12-30.md).** Escrita el 2026-12-30 a partir del análisis de
[upcomputer](https://github.com/krl-gr/upcomputer), un fork de T3 Code con licencia MIT. Upcomputer resolvió estos dos
problemas con el mismo SDK que usa Piopio (`@anthropic-ai/claude-agent-sdk` 0.3.319). Esta spec toma sus ideas, no su
código.

**En una línea:** Piopio sabe cuánto te queda del plan de Claude Code antes de chocar con el límite. Además, un mensaje
que escribes mientras Claude Code trabaja le llega en el mismo turno, en vez de esperar a que termine.

## 1. Lo que hay hoy

- **El plan solo se ve cuando se acaba.** `ClaudeCodeRuntime.rateLimit` ([claude-code.ts:521](../../packages/engine/src/runtimes/claude-code.ts))
  lee el `rate_limit_event` del SDK, pero solo le importan dos casos: rechazado, o siguiendo con uso extra de pago.
  Con eso `when-out.ts` mueve la conversación al siguiente modelo de tu lista (62). Antes de ese momento Piopio no sabe
  nada. Es justo el problema que dejó A4 aparcado en la spec 31 (§7: "Piopio can't see how much is left until it
  fails"). También bloquea la regla de 62 §6, que reserva la mitad de cada ventana para ti antes de que una
  automatización use el plan.
- **Los mensajes mientras trabaja esperan al final del turno.** En el composer, Intro deja el mensaje en cola y ⌥Intro
  lo manda "Steering" (`Composer.swift`, `whenBusy: "steer"`). Con el agente de Piopio, ⌥Intro usa el `steer` de pi.
  Con un agente de código las dos teclas hacen lo mismo: `CodingAgentRuntime.submit`
  ([coding-agent-runtime.ts:177](../../packages/engine/src/runtimes/coding-agent-runtime.ts)) lo pone en `followUps`
  hasta que acaba el turno. Si Claude Code está veinte minutos con un `npm test`, tu "para, eso no" llega veinte minutos
  tarde.

## 2. Lo que ofrece el SDK (comprobado en 0.3.319)

| Qué | API | Notas |
|---|---|---|
| Cuánto queda del plan | `query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })` | Devuelve `subscription_type` y `rate_limits` con `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`… (`utilization` 0–100 y `resets_at` en ISO). `rate_limits_available: false` con clave de API, Bedrock o Vertex. `skipBehaviors` evita leer los transcripts locales. **Experimental:** el nombre cambiará. |
| Cuánto queda, durante el turno | `rate_limit_event` → `rate_limit_info` | Ya llega a Piopio. Trae `utilization`, `status: "allowed_warning"` y `surpassedThreshold`, que hoy se ignoran. |
| Un mensaje dentro del turno | `SDKUserMessage.priority: "now" \| "next" \| "later"` | `"next"`: Claude lo lee en el siguiente paso del mismo turno. `"now"` puede cortar una respuesta a medias. Upcomputer usa `"next"`. |
| Liberar a Claude de un comando largo | `query.backgroundTasks(toolUseId)` | Pasa a segundo plano un Bash o un subagente en primer plano, como Ctrl+B en la terminal. La tarea sigue y avisa con `task_notification` al acabar, que Piopio ya sabe leer (419d75fb). Lanza un error si `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS` está puesto. |
| Retirar un mensaje aún no leído | `query.cancelAsyncMessage(uuid)`, sin documentar en los tipos (control request `cancel_async_message`) | Devuelve `true` solo entre el `queued` y el `started` del mensaje (P0 §5). |
| Saber que lo leyó | `command_lifecycle` con `command_uuid` = el `uuid` del mensaje | `queued`, `started` (lo recoge), `completed`, `cancelled` (P0 §4). |

## 3. Decisiones propuestas

### Cuánto queda del plan (QP)

- **QP1 · Lo pregunta el propio Claude Code, nunca sus credenciales.** Piopio usa la llamada de uso del SDK y el
  `rate_limit_event`. No lee el Keychain ni llama al endpoint de claude.ai por su cuenta. Así sigue valiendo CA2 (31 §4).
  Upcomputer sí lee el inicio de sesión para otras cosas, como canjear créditos de reinicio o reconocer la misma cuenta en
  varias máquinas. Eso no se copia.
- **QP2 · Sin procesos de más.** Si hay una conversación abierta en Claude Code, se pregunta a su `query`. Si no, se usa
  la consulta inactiva que ya abre `readModels` (`coding-agents.ts`), con un prompt que nunca envía nada. Esa consulta
  tiene que ser pasiva: sin hooks, sin servidores MCP del usuario ni de claude.ai y sin iniciar sesión. Hoy pasa
  `settingSources: []`, que deja fuera los hooks y los MCP del proyecto y del usuario, pero **conecta todos los conectores
  de claude.ai** (P0 §2). Con `mcpServers: {}`, `strictMcpConfig` y `ENABLE_CLAUDEAI_MCP_SERVERS=false` no se conecta
  ninguno. `readModels` usa las mismas opciones; ese arreglo vale por sí solo.
- **QP3 · Cuándo se pregunta.** Durante un turno, gratis, con cada `rate_limit_event`. Fuera de un turno, al abrir el
  selector de modelos o Settings › Models, como mucho una vez cada 5 minutos. También justo antes de que una
  automatización use el plan (62 §6, cuando llegue UO-3). Nunca con un temporizador en segundo plano.
- **QP4 · Qué se guarda.** Por agente, cada ventana con su porcentaje usado y la hora a la que se reinicia, además del
  tipo de plan. Se lee la lista `rate_limits.limits` (sesión, semanal y semanal por modelo, ya con nombre), y si falta,
  `five_hour` y `seven_day`; el resto de claves, muchas con nombres en clave, se ignora (P0 §1). `ClaudeCodeRuntime.planLimit` pasa a ser una foto de estas ventanas, y `when-out.ts` sigue leyendo
  `resetsAt` como hoy. Con una clave de API no hay ventanas, y el gasto se cuenta como dice CA6.
- **QP5 · Dónde se ve (bocetos antes de construir).** Lo mínimo:
  - en la fila del agente en Settings › Models: "Sesión 42 % · se reinicia a las 18:30 · Semana 61 %";
  - en la segunda línea de la fila del agente en el selector, el número más alto: "Opus 5.5 · Pro · 42 % de la sesión";
  - un aviso en el composer cuando una ventana pasa del 90 %, una vez por ventana: "Te queda el 8 % de la sesión de
    Claude Code. Se reinicia a las 18:30."
  - En Overview (34), la fila del plan con las mismas ventanas.

  Ninguno de estos sitios se toca sin enseñar antes el boceto.
- **QP6 · Si la API cambia, no se rompe nada.** La llamada vive en una función con su propio tiempo límite. Si falla o
  desaparece, no se muestran números y Piopio sigue como hoy. El SDK ya está fijado a la versión del CLI (31 §6). El
  agente falso (`PIOPIO_FAKE_CLAUDE_CODE=1`) devuelve ventanas para los tests y las capturas.
- **QP7 · Con el plan agotado no se gasta un turno.** Si al empezar un turno la ventana que toca está al 100 % y su
  reinicio aún no ha llegado, `when-out.ts` actúa antes de enviar: siguiente modelo de la lista, o esperar. Hoy lo hace
  después de que Claude Code rechace el turno.
- **QP8 · Codex y Antigravity, fuera de esta spec.** Codex da sus ventanas con `account/rateLimits/read` y
  `account/rateLimits/updated`, pero solo en `codex app-server`, no en `codex-acp`: es la otra propuesta del análisis.
  Según la documentación de upcomputer, Antigravity las da con `agy usage` desde la 1.5.22. Está por comprobar.

### Escribirle mientras trabaja (MT)

- **MT1 · Las mismas teclas que con el agente de Piopio.** Intro sigue dejando el mensaje para después del turno.
  ⌥Intro lo manda a Claude Code al momento con `priority: "next"` y un `uuid` propio. La línea de la cola dice
  "Steering", como ya hace.
- **MT2 · Si un comando le tiene bloqueado, se pasa a segundo plano.** Se aplica cuando hay un mensaje "Steering"
  esperando y Claude Code tiene un Bash o un subagente en primer plano. Piopio llama a `backgroundTasks(toolUseId)` en
  cuanto llega su `task_started` con `is_backgrounded: false`, que tarda unos 3 segundos; antes devuelve `false`
  (P0 §3). En la prueba, Claude leyó el mensaje a los 6 s en vez de a los 42. El comando sigue y su tarjeta dice
  "Sigue en segundo plano para leer tu mensaje". Claude puede volver a esperarlo por su cuenta si su tarea necesita la
  salida, así que la tarjeta no promete más que eso. Al acabar se cierra con el `task_notification` que ya se maneja. Otras
  herramientas acaban primero (WebFetch y WebSearch ya se apartan solas: `detachedToolCall`). Si Claude Code no deja
  pasar comandos a segundo plano, el mensaje espera al siguiente paso.
- **MT3 · Nunca `"now"`.** Piopio no corta una respuesta a medias para meter tu mensaje.
- **MT4 · El mensaje aparece donde Claude lo leyó.** Mientras no lo lee, está en la cola del composer, con Editar y
  Quitar. Cuando llega su `command_lifecycle` `started`, pasa al transcript detrás del último resultado de herramienta, que es
  donde Claude lo leyó, como hace el `steer` de pi. Si el turno acaba sin leerlo, se convierte en
  el mensaje del siguiente turno, sin perderse.
- **MT5 · Quitar es retirar de verdad.** Mientras no se ha leído, Quitar llama a `cancelAsyncMessage` con su `uuid`. Solo
  funciona después del `queued`: si se pulsa antes, Piopio espera a ese evento y lo retira entonces. Si Claude Code ya lo
  había recogido (`started`), el mensaje se queda en el transcript y la cola lo dice.
- **MT6 · Lo que empieza por `/` va después del turno.** Claude Code espera al final del turno para las órdenes con
  barra aunque lleven `"next"`. Piopio no lo intenta. La línea dice "Queued" y explica que las órdenes van al acabar el
  turno.
- **MT7 · Sin punto de control propio.** Un mensaje leído a mitad de turno forma parte de ese turno. Deshacer vuelve al
  principio del turno, como con el agente de Piopio.
- **MT8 · Codex y Antigravity siguen igual.** ACP no tiene nada equivalente. Codex sí (`turn/steer`), pero solo por
  `app-server`. Con ellos ⌥Intro sigue esperando al final del turno, y la cola lo dice ("Codex lo leerá cuando acabe").

## 4. Fases

| Fase | Qué | Hecho cuando |
|---|---|---|
| **P0** ✓ | Prueba con el Claude Code real del usuario: la respuesta de uso y lo que tarda; que la consulta inactiva no arranca hooks ni MCP; `"next"` durante un `sleep 60` en Bash con y sin `backgroundTasks`; cómo se confirma que lo leyó; `cancel_async_message` | Hecho el 2026-12-30: [nota](../research/claude-code-p0-2026-12-30.md) |
| **P1** ✓ | QP1–QP4, QP6 y QP7 en el motor: las ventanas en el estado del agente en el protocolo, el agente falso y `when-out.ts` antes de enviar | Tests: con el falso al 100 %, una conversación nueva no envía nada a Claude Code y sigue con el siguiente modelo de la lista |
| **P2** ✓ | Bocetos de QP5 y de las líneas de la cola de MT2, MT6 y MT8 | El usuario los aprueba |
| **P3** ✓ | QP5 en la app | Settings › Models y el selector muestran las ventanas del Claude Code real |
| **P4** ✓ | MT1–MT7 en el motor y la app | Con Claude Code en un `npm test` largo, ⌥Intro "para" llega en segundos, el test sigue en segundo plano y el transcript muestra el mensaje donde se leyó |
| **P5** ✓ | Artículo de la guía (`docs/guide/`) sobre usar Claude Code en Piopio: las ventanas y ⌥Intro | `corepack pnpm web` pasa |

## 5. Preguntas abiertas

- **¿Intro también debería llegar al momento con un agente de código?** Upcomputer lo hace por defecto. Aquí se propone
  mantener las mismas teclas que con el agente de Piopio, para que Intro y ⌥Intro signifiquen lo mismo en cualquier
  conversación.
- **¿Avisar al 90 % o al 80 %?** Claude Code manda su propio `allowed_warning` con `surpassedThreshold`. Se podría avisar
  cuando lo manda él, en vez de fijar un número.
- **Qué hacer si cambia la API experimental.** QP6 cubre que no se rompa. Si un día desaparece sin sustituta, nos
  quedamos con lo que dice `rate_limit_event` durante los turnos.

## 6. Lo construido

**P1 (2026-12-30), en el motor:**

- `plan-windows.ts` lee las ventanas de la respuesta de uso (la lista `limits`, y si falta `five_hour`, `seven_day` y
  las semanas por modelo) y del `unifiedWindows` de cada `rate_limit_event`, en escala 0–1. También dice si una ventana
  llena retiene un modelo y hasta cuándo (`fullWindow`).
- `ClaudeCodeAgent` (`coding-agents.ts`) guarda la última lectura. `planWindows()` la vuelve a leer si tiene más de
  5 minutos: primero pregunta a la consulta de una conversación abierta (`opened` y `closed`, desde
  `runtimes/claude-code.ts`) y, si no hay ninguna, a una consulta pasiva propia. `noteRateLimit` la actualiza con cada
  aviso de límite de un turno. `passiveOptions` es la configuración pasiva de QP2, y la usan también `readModels` y las
  preguntas de una vez (títulos, sugerencias), que antes conectaban los conectores de claude.ai.
- Protocolo: `PlanWindow` y `ProviderInfo.agent.plan` (`windows`, `checkedAt`), regenerados para Swift. Settings ›
  Models los recibe con `providers.list`, pero aún no los muestra (P3).
- QP7: `WhenOut.beforeSending` pregunta al anfitrión `fullUntil` por el modelo actual. Si Claude Code dice que una
  ventana está llena, lo marca como agotado hasta su reinicio en `UsedUp`, y el envío ya existente salta al siguiente
  modelo de la lista. Solo actúa cuando hay lista, como el resto de 62. **Sin otro modelo libre, el mensaje se envía**
  y la espera la hace el camino de siempre, después del rechazo. Esperar antes de enviar queda para más adelante.
- El falso responde a la llamada de uso. `PIOPIO_FAKE_CLAUDE_PLAN="session=100,weekly=40,opus=100"` fija los
  porcentajes, y `fakeUsageReads` cuenta las lecturas.
- Tests: `plan-windows.test.ts` (con las formas del CLI real), `coding-agents.test.ts` (una lectura cada 5 minutos, la
  consulta pasiva, la consulta abierta primero, y un SDK sin la llamada no dice nada) y `when-out.test.ts` (al 100 % el
  mensaje va a Codex sin turno para Claude Code, y con sitio vuelve).
- Probado con el CLI real 2.1.358: la lectura tardó 406 ms y dio la sesión, la semana y la semana de un modelo.

**P2 (2026-12-30):** los bocetos en [docs/design/plan-and-steering](../design/plan-and-steering/README.md), aprobados por
el usuario el mismo día. Las preguntas que la spec dejaba abiertas se cerraron así: el selector enseña la ventana más llena
de las que cuentan para el modelo, y nada por debajo del 50 %; el selector y el aviso ignoran lecturas de más de una hora;
ámbar desde el 90 % y nunca rojo.

**P3 (2026-12-30), en la app:**

- Motor: `ClaudeCodeAgent.onPlan` avisa cuando cambian las ventanas, y el servidor lo manda a la app como la notificación
  `providers.plan` (`AgentPlan`, el mismo tipo que `ProviderInfo.agent.plan`). La app lo guarda en su lista de
  proveedores (`EngineController.agentPlan`), así que el selector y el aviso se mueven durante la conversación.
- `PlanWords` (PiopioKit) decide qué se dice en cada sitio y tiene sus tests: las filas de Settings, la línea del selector
  y la de su submenú (`held`), el aviso (con una clave por ventana) y la línea de Overview.
- Settings › Models: las ventanas bajo la fila de Claude Code, con barra, porcentaje y reinicio, y "As Claude Code said
  at…". Selector: la segunda línea de la fila del agente y, en su submenú, "back at…" en el modelo que una ventana
  llena retiene. Composer: el aviso del 90 %, que con lista dice quién sigue y sin ella ofrece **Choose a model…**; ✕ lo
  cierra hasta la siguiente ventana, en toda la app. Overview: la segunda línea en la fila del proveedor, solo al
  agrupar por proveedor, porque Overview no tiene una vista "por quién paga".
- Diferencia con los bocetos: el aviso sale al 90 % y no antes con el `allowed_warning` de Claude Code, que el motor aún
  no transmite. Los porcentajes se escriben "92%", como el aviso del contexto.

**P4 (2026-12-30), en el motor y la app:**

- `CodingAgentRuntime` guarda los mensajes enviados con ⌥↩ en `steering`, aparte de los que esperan al final del turno,
  y la cola los enseña primero como "Steering". `steerable` dice si el agente puede leerlo ya o por qué espera (el
  nuevo campo `waits` de `QueuedInput`). `steerRead` lo pone en el transcript cuando el agente lo lee, y si el turno ya
  había acabado, adopta el turno que el agente abre para él. `steerGone` lo quita. Lo que espera al final del turno no
  sale mientras quede uno enviado con ⌥↩. Quitar (`sessions.queue.remove`) funciona ahora en cualquier agente de código,
  y Stop retira primero lo enviado con ⌥↩.
- `ClaudeCodeRuntime` lo manda con `priority: "next"` y un `uuid`, y sigue su `command_lifecycle` (`queued`, `started`,
  `cancelled`). Quitar usa `cancelAsyncMessage`: si se pulsa antes del `queued`, lo retira al llegar. El Bash o
  subagente en primer plano (`task_started` con `is_backgrounded: false`) se pasa a segundo plano con `backgroundTasks`
  en cuanto hay un mensaje esperando, reintentando cada segundo hasta 15. Su resultado lleva `movedForMessage`, que
  llega a la tarjeta como `ToolDetails.terminal.movedForMessage`. Las órdenes con `/` esperan con "commands go after the
  turn". Codex y Antigravity, con "<agente> reads it when its turn ends".
- App: la línea de la cola añade el motivo en gris. Un comando movido cuenta como comando en segundo plano y dice
  "in the background, so it could read your message" hasta que su tarea acaba.
- El agente falso entiende los mensajes con `next`, `command_lifecycle`, `backgroundTasks` y `cancelAsyncMessage`, con
  dos pasos nuevos: `wait: <ms>` (un Bash que se puede mover) y `hold: <ms>` (uno que no).
- Probado con el CLI real 2.1.358 y Haiku: con un `sleep 40` en primer plano, el mensaje salió como "Steering", el
  comando pasó a segundo plano con `movedForMessage`, el mensaje quedó en el transcript tras el comando, y Claude
  contestó a los 9 s en vez de a los 40.

**P5 (2026-12-30):** [Work with Claude Code, Codex or Antigravity](../guide/coding-agents.md) explica ↩ y ⌥↩ mientras
el agente trabaja (lo que lee cada agente, el comando que pasa a segundo plano, Edit, Remove y Stop) y cuánto queda del
plan de Claude Code. Antes no había ningún artículo sobre ⌥↩. El párrafo del plan que estaba en
[Connect a model](../guide/connect-a-model.md) pasa a ser un enlace al artículo nuevo, que está listado en el índice de
la guía.

