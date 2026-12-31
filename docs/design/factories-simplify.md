# Factorías más sencillas: propuesta acordada e instrucciones

Este documento recoge el diseño acordado tras la revisión conjunta (usuario, Antigravity y Claude) para rehacer la UX de Factories usando el motor actual, junto con las correcciones a los cambios sin commitear en `main` y el orden de implementación.

Fecha: 2026-12-29 (actualizado con el User Journey completo, los 3 estados de `Factories`, el ajuste de `Home` y el encaje con `66-project-outcomes.md`).

> **Nota sobre la maqueta:** `factories-simplify.html` / `factories-simplify.png` reflejan la primera versión (donde la Pantalla 3 vivía en *Needs you*). Tras revisar la app real —donde *Needs you* se fusionó en `Home › Waiting on you`— acordamos mover la bandeja de revisión a **`Factories`** y dejar **`Home`** tranquilo con una sola fila agrupada.

---

## La idea

Una factoría coge tickets, los hace, los prueba y abre un PR. Tú solo intervienes cuando hace falta. Hoy el motor ya funciona así, pero la interfaz enseña las tripas del sistema: el brief con comandos de shell, cuatro pestañas (`Line`, `Intake`, `History`, `Setup`) y un Setup con decenas de opciones.

La dirección final combina lo mejor de los dos conceptos originales y resuelve el recorrido completo:

- **`Factories` (barra lateral)** es la casa común de todas tus factorías y adapta su forma según el estado:
  1. **Sin factorías (Día 0):** abre directamente el creador en una frase.
  2. **Con factorías y 0 pendientes:** vista serena con lo que corre ahora, tu lista de factorías y los últimos merges (nunca una bandeja partida vacía).
  3. **Con pendientes (PRs, dudas, briefs…):** bandeja de revisión Master-Detail (estilo *Assembly Deck*) para todas las factorías juntas, con **diff inline** y **`Merge ⌘↩`** en cadena. Al vaciarla, vuelve automáticamente al estado 2.
- **Dentro de una factoría** (al abrirla desde su proyecto en la barra lateral o desde `Factories`): un solo hilo vivo (estilo *Autopilot Stream*), sin pestañas, con un **inspector lateral (`◨`)** para la configuración.
- **`Home › Waiting on you`** nunca se satura: cuando haya trabajo de factorías esperando, muestra **una sola fila agrupada** (`● Factories · 4 waiting for you ›`) que te lleva directo a la bandeja de `Factories`.

Cosas que no cambian:

- El motor sigue igual salvo los 5 cambios pequeños listados en «Cambios en el motor».
- **Hands-off** (`hands_off`) es el modo por defecto (ya aplicado en los cambios sin commitear en `main`).
- Los textos de la interfaz siguen en **inglés**, en lenguaje llano (sin `&` ni rayas largas), como el resto de la app.
- **Terminología consistente:** siempre **«brief»** para el plan de un solo job; **«plan»** reservado únicamente para las iniciativas multi-job. Para una factoría parada se mantienen las palabras que ya usa la app (**`Stopped`**, **`Stop the Line`**, **`Resume`**), nunca *Paused*/*Pause*.

---

## User Journey: dónde se crea y dónde vive cada cosa

Una factoría siempre pertenece a un proyecto git (`SF1`), pero se puede crear desde dos puntos de entrada que llevan exactamente a la misma pantalla de creación en una frase:

1. **Desde `Factories` en la barra lateral:**
   - Si tienes 0 factorías, es lo primero que ves al entrar (con selector discreto de proyecto arriba).
   - Si ya tienes factorías, pulsando **`New Factory…`** arriba a la derecha.
2. **Desde un proyecto** (clic derecho en el proyecto en la barra lateral → `New Factory…`, ajustes del proyecto, o pidiéndolo en el chat del proyecto):
   - Abre la misma pantalla con ese proyecto ya preseleccionado.

Una vez pulsas **`Turn On`**, la factoría aparece en los dos sitios:
- Debajo de su proyecto en la barra lateral (`piopio → ▢ Autopilot`), con su punto amarillo si espera por ti o anillo gris si trabaja.
- Dentro de **`Factories`**, donde convive con el resto de tus factorías.

---

## Pantalla 1 · Crear con una frase (y Estado Día 0 de `Factories`)

Sustituye al flujo actual de elegir playbook → *Make Draft* → *Setup* → *Activate…*.

```
Factories  [Experimental]                                      Project: [piopio ▾]
──────────────────────────────────────────────────────────────────────────────────
                         Turn issues into pull requests
         Describe what you want Piopio to keep doing in piopio.

  ┌──────────────────────────────────────────────────────────────────────────┐
  │ Take GitHub issues labeled autopilot, implement them, run the tests      │
  │ and open a pull request for each…                         [ Continue ]   │
  └──────────────────────────────────────────────────────────────────────────┘
                         Or start from one of these
  ┌─────────────────────┐ ┌─────────────────────┐ ┌─────────────────────┐
  │ Issues to PRs       │ │ Fix bugs, test first│ │ Weekly upkeep       │
  │ Take issues with a  │ │ Write a failing test│ │ Update packages or  │
  │ GitHub label…       │ │ before fixing…      │ │ add missing tests…  │
  └─────────────────────┘ └─────────────────────┘ └─────────────────────┘
```

Al enviar la frase (o pulsar uno de los 3 atajos), Piopio crea el borrador y enseña la tarjeta viva en el mismo sitio:

```
                 (burbuja del usuario) Take the issues labeled autopilot, do them and open a PR for each.

Here is the draft for piopio. 4 open issues match right now.
┌──────────────────────────────────────────────────────────────────────────┐
│ Takes     GitHub issues labeled `autopilot`, and what you add    4 open  │
│ Does      Writes a brief, implements, tests, reviews, opens a PR 2 at once│
│ Asks you  Only before merging, or when something is unclear      Change  │
│ Spends    Up to $3 a job and $15 a day, on this Mac              Change  │
├──────────────────────────────────────────────────────────────────────────┤
│ ☑ Start with the 4 open issues          [Try One Issue…]      [Turn On]  │
└──────────────────────────────────────────────────────────────────────────┘
[ Change the draft: "only bugs", "ask me before it starts"… ]          (↑)
```

Reglas:

- La frase va al modelo con `make_factory` (`packages/engine/src/factories/tools.ts`), que ya crea el borrador y cuenta los issues que encajan (`draftFactory`).
- Los 3 atajos rellenan la frase para *Issue to PR*, *Bug fixer* y mantenimiento semanal (*Dependency keeper* / *Test writer* / *Docs keeper*).
- **`Turn On`** activa el borrador ahí mismo, sin pasar por Setup. Si falta algo (repo en GitHub, confiar en el proyecto), la tarjeta lo dice en una línea y el botón lleva a resolverlo.
- `☑ Start with the N open issues` activa incluyendo las issues abiertas que coinciden.
- **Un compositor, un significado:** el compositor de esta pantalla **solo modifica el borrador**.
- **`Try One Issue…`** lanza el trial existente sin publicar en GitHub.

---

## Pantalla 2 · `Factories` en el día a día (dos estados según haya pendientes)

Sustituye la página actual de tarjetas con líneas de estaciones (`FactoriesList.swift`) y asume el rol de bandeja de revisión para **todas** las factorías sin saturar `Home`.

### Estado A · Hay trabajo esperando por ti (Bandeja de revisión con diff inline)

```
Factories  4 waiting on you · 2 working             [All factories] [New Factory…]
┌─────────────────────────┬──────────────────────────────────────────────────────┐
│ Ready to merge · 3      │ Keep sidebar scroll on reload              PR #453 ↗ │
│ ▸ ● Keep sidebar scroll │ The sidebar stays where you left it when projects    │
│     Autopilot · +19 −6  │ reload, instead of jumping to the top.               │
│     1 thing to look at  │                                                      │
│   ● Parse verbose pytest│ ┌ ● It changed an existing test                    ┐ │
│     Autopilot · Proved  │ │   SidebarScrollTests.swift +3 −1, shown first    │ │
│   ● Update 6 packages   │ └──────────────────────────────────────────────────┘ │
│     Dependency keeper   │ The rest: 2 of 2 proved · CI passed · Review found   │
│                         │ nothing · Evidence and details                       │
│ A question · 1          │ ┌ SidebarScrollTests.swift                 +3 −1 ──┐ │
│   ● Auto-archive logs   │ │ - XCTAssertEqual(offset, 0)                      │ │
│     Autopilot · before  │ │ + XCTAssertEqual(offset, saved)                  │ │
│                         │ ├ Sidebar.swift                           +16 −5 ──┤ │
│ ─────────────────────── │ │ + .onChange(of: engine.projectsGeneration) { … } │ │
│ Your factories          │ └──────────────────────────────────────────────────┘ │
│   ◌ Autopilot   2 run › ├──────────────────────────────────────────────────────┤
│     Dependency keeper › │ [ Ask for a change… ]             [Close] [Merge ⌘↩] │
└─────────────────────────┴──────────────────────────────────────────────────────┘
```

- **Panel izquierdo:** lista agrupada por lo que pide (*Ready to merge*, *A question*, *Brief ready*, *Accept*…), indicando la factoría y si hay algo que mirar o ya está probado. Al pie, acceso compacto **Your factories** para saltar al hilo de cualquiera (y en la cabecera, **`All factories`** para ver el estado sereno aunque haya pendientes).
- **Panel derecho:**
  - resumen de una frase;
  - **lo que hay que mirar primero** (falló, sin probar, test existente cambiado, *worth a closer look*, comentario de Review, base movida);
  - una línea gris con el resto + desplegable **`Evidence and details`** (comandos, salida, brief completo);
  - **diff inline en la misma pantalla**, mostrando primero los ficheros señalados;
  - barra fija inferior: campo **`Ask for a change…`** (envía de vuelta con nota con `↩`), **`Close`** y **`Merge ⌘↩`**, que mergea y salta automáticamente al siguiente pendiente.
- Las dudas (*A question*) se responden aquí mismo con botones de 1 clic (las opciones propuestas) o escribiendo tu respuesta.
- Cuando se resuelve el último pendiente, la pantalla pasa suavemente al **Estado B**.
- **Nunca reorganizar la pantalla bajo el cursor:** al revés (estando ya en el Estado B cuando llega un nuevo PR o duda), la vista **no** salta sola a la bandeja; aparece un aviso discreto arriba (`1 new waiting · Review`) y solo entra en la bandeja cuando tú lo pulsas (o al abrir `Factories` de nuevo).
- **Fuente única de verdad:** el mismo pendiente aparece en la bandeja de `Factories` y en el hilo de su factoría, pero ambos leen exactamente la misma parada (`gate`) del motor sin estado propio duplicado; lo que se responde en uno desaparece al instante del otro.

### Estado B · Nada espera por ti (trabajando en segundo plano o todo quieto)

Nunca se muestra una bandeja partida con el panel derecho vacío. En su lugar, una columna serena (`max-w: 740pt`):

```
Factories  Nothing waiting on you · 2 working now                   [New Factory…]
──────────────────────────────────────────────────────────────────────────────────
  Nothing waiting on you
  Autopilot is working on 2 issues in piopio. Pull requests will appear here.

  Working now                                        (solo si hay algo corriendo)
  ┌────────────────────────────────────────────────────────────────────────────┐
  │ ◌ Export monthly report to CSV   Autopilot · Check · 42 of 42 tests  3m › │
  │ ◌ Retry GitHub 502 on intake     Autopilot · Implement               1m › │
  └────────────────────────────────────────────────────────────────────────────┘

  Your factories
  ┌────────────────────────────────────────────────────────────────────────────┐
  │ Autopilot  piopio                                    12 merged this month  │
  │ GitHub · autopilot · Only before merging · 2 working, 2 queued     Open ›  │
  ├────────────────────────────────────────────────────────────────────────────┤
  │ Dependency keeper  piopio                             4 merged this month  │
  │ Every Monday at 09:00 · Next run in 6 days                         Open ›  │
  ├────────────────────────────────────────────────────────────────────────────┤
  │ Bug fixer  website                                                Stopped  │
  │ Stopped · GitHub · bug                                           Resume ›  │
  └────────────────────────────────────────────────────────────────────────────┘

  Recently shipped
  ✓ Parse verbose pytest results · Autopilot · PR #452 merged        just now
  ✓ Fix Safari cookie expiry · Autopilot · PR #449 merged             3 h ago
```

Si tampoco hay nada corriendo, el bloque *Working now* se oculta y la cabecera dice *"All quiet"*.

---

## Pantalla 3 · Dentro de una factoría: un solo hilo + Inspector (`◨`)

Sustituye a las 4 pestañas (`Line`, `Intake`, `History`, `Setup`) de `FactoryPage.swift` (`enum FactoryTab`).

```
Autopilot  piopio · Only before merging       12 merged this month · 0 reverted  [◨]
────────────────────────────────────────────────────────────────────────────────────
Waiting on you · 2
┌ ● Parse verbose pytest results                                   PR #452 · +44 −3 ┐
│   Reads every test pytest -v prints, so the evidence names all of them.           │
│   ✓ Done and proved · CI passed · Review found nothing                            │
│                                           [Ask for a Change] [Review] [Merge]     │
└───────────────────────────────────────────────────────────────────────────────────┘
┌ ● Auto-archive old engine logs                                   #421 · a question┐
│   The issue does not say after how long, or whether archived logs are deleted.    │
│   [Compress after 30 days, delete after 90]                                       │
│   [Only compress after 30 days]                                                   │
│   [Or answer in your words…]                                    [Ask on GitHub]   │
└───────────────────────────────────────────────────────────────────────────────────┘
Working now
  ◌ Export monthly report to CSV     Check · 42 of 42 tests                   3 min
  ◌ Retry GitHub 502 on intake       Implement                                1 min
  ○ Next: Allow a custom port in the CLI, and 1 more
Done
  ✓ Fix Safari cookie expiry · merged                                        3 h ago
  ✓ Dark receipts in the PDF · merged                                        1 h ago
  – 3 issues left out · see why
[ Add a change, or paste an issue link… ]                                        (↑)
```

Reglas:

- **Orden fijo:** `Waiting on you` → `Working now` → `Next` → `Done`. Lo que te espera siempre va arriba.
- **Solo lo que te espera es una tarjeta.** Todo lo demás son líneas en gris que abren `FactoryJobPage`.
- **Todas las paradas tienen tarjeta en este hilo:** PR listo, brief en Supervised (o si Hands-off pausa), duda, Accept de externos, plan de iniciativa, nota de un paso, límites alcanzados y tarjetas de aprendizaje (`FactoryLookBackCard`).
- **`Review`** en una tarjeta de PR del hilo salta directo a ese PR en la bandeja con diff inline de `Factories` (o abre el diff). **`Ask for a Change`** pide la nota ahí mismo.
- **Un compositor, un significado:** el compositor inferior **solo añade trabajo a la cola** (texto libre o enlace a un issue). Nunca interpreta cambios de configuración ni feedback de un PR.
- **History:** la línea de la cabecera (`12 merged this month · 0 reverted`) y el enlace del inspector abren la vista de History como hoja o subpágina.
- **Intake:** la línea `N issues left out · see why` abre la vista actual de Intake como hoja o subpágina.

### El inspector (`◨`) sustituye a la pestaña Setup

Panel lateral derecho (`~292pt`) que se abre/cierra con `◨`:

- **Takes:** GitHub y su etiqueta (interruptor). Linear, Jira, schedule y automations bajo `Add`.
- **Asks you:** tres opciones claras y coherentes con «brief»:
  - `Only before merging` (`hands_off`), subtítulo `And when something is unclear` — **por defecto**;
  - `The brief, and before merging` (`supervised`);
  - `Never: it merges by itself` (`lights_out`), mostrando qué falta si aún no puede activarse.
- **Spends:** `$/job`, `$/day`, gasto de hoy y dónde corre (`On this Mac`, con `Move…`).
- **Advanced** (plegado): pasos de la línea (`Edit…`), base check, scenarios, reglas de Review, rutas de *worth a closer look* y límites finos (minutos, turnos, decisiones en espera, tope de tokens).
- Al pie: **`History`** y **`Stop the Line`** (o **`Resume`** si está `Stopped`).

---

## Pantalla 4 · `Home › Waiting on you` (sin saturación)

En `HomeView.swift`, para evitar que varios PRs o dudas de factorías entierren chats y agentes personales:

- Todos los ítems pendientes de factorías (`decision.source.kind == .factory`) se agrupan en **una sola fila** en `Waiting on you`:
  - `● Factories · 4 waiting for you`
  - Subtítulo: `3 ready to merge, 1 question across 2 factories`
  - Acción a la derecha: **`Review ›`** → navega directamente a **`Factories`** (Estado A, bandeja de revisión).
- Si no hay nada pendiente en factorías, la fila no aparece.
- Las notificaciones del sistema y el menú superior siguen pudiendo apuntar al elemento concreto abriendo `Factories` con ese ítem seleccionado.

---

## Encaje futuro con Outcome-Driven Development (`docs/spec/66-project-outcomes.md`)

Este diseño es totalmente compatible con los futuros **Outcomes / Objetivos** del coordinador:

- **Frontera clara para el usuario:**
  - **Factory** = línea repetible sobre trabajo conocido (issues, bugs, mantenimiento → PRs verificados).
  - **Outcome (spec 66)** = persecución exploratoria de una métrica en el Coordinador (hipótesis → experimentos → mediciones → pivotes).
- **Mismo ADN de UX:** creación en 1 frase → borrador vivo con límites → encender; vista de hilo + panel lateral (sin pestañas); preguntas con opciones + respuesta libre; evidencia medida por el motor.
- **Regla de diseño a mantener en la bandeja de revisión (`Factories`):** estructurar el panel derecho de forma genérica (*resumen en 1 frase → bloque de evidencia/alerta → línea de estado → diff inline → barra fija de acción*). Es únicamente una regla de diseño para no cerrarnos puertas: **no se construye nada para Outcomes ahora**.

---

## Cambios en el motor

Cinco cambios pequeños y acotados, cada uno con pruebas en `packages/engine/test/`:

1. **Resumen de una frase en el brief (`playbooks.ts`).**
   - En `SPECIFY`, pedir que `## What changes` empiece siempre con **una frase en palabras de usuario, sin rutas ni código** (el detalle opcional va en frases siguientes).
   - En `## Done when`, cada requisito es una frase llana sin rutas ni nombres de tests; las rutas y nombres de tests van **solo** después de `Check:`.
   - Revisar también los apéndices de *Bug fixer*, *Dependency keeper*, *Test writer* y *Docs keeper*.
   - La UI muestra la primera frase de `What changes` en las tarjetas del hilo y en la bandeja de `Factories`.
2. **Dudas con respuestas propuestas (`playbooks.ts`, `runner.ts`, protocolo).**
   - Pedir en `## Needs clarifying` de 2 a 3 respuestas posibles (una por línea) debajo de la pregunta.
   - Parsearlas y enviarlas en el gate `clarify` como `options?: string[]`.
   - Pulsar una opción equivale a responder `answer` con ese texto. Si no hay opciones, se comporta como hoy.
3. **Exponer `remarks` de Review en el protocolo (`packages/protocol/src/factories.ts`).**
   - Lights out ya comprueba `job.remarks[reviewStationId]` (`lights-out.ts:80-87`), pero `remarks` no llega a la app de Mac.
   - Exponerlo en el job del protocolo para que `"Review found nothing"` y la pastilla de Review usen exactamente la misma señal que Lights out.
4. **Activar con las issues abiertas (`factories.activate`).**
   - Permitir activar seleccionando todas las issues abiertas que encajan en un solo paso para que **`Turn On`** con `☑ Start with the N open issues` funcione directo desde la Pantalla 1.
5. **Actualizar la descripción de `make_factory` (`packages/engine/src/factories/tools.ts:69`).**
   - Dejar de decir *"asks the user to approve each brief and each merge"* y reflejar el nuevo default (`hands_off`): pregunta antes de mergear, y antes solo cuando algo no está claro o es sensible.

---

## Correcciones a los cambios sin commitear en `main` (Paso 1)

En `main` hay 11 ficheros modificados sin commitear (Hands-off por defecto, brief y PR plegados, Setup con *Advanced*, guía actualizada). Las pruebas del motor afectadas y `xcodebuild` de `Piopio.app` pasan, pero hay 6 puntos concretos que corregir antes de commitear este paso intermedio:

1. **No mezclar «Plan» y «Brief».**
   - Volver a **`Brief ready`** en `FactoryLine.swift` (dejando `Plan ready` solo para iniciativas en `FactoryParts.swift`).
   - Cambiar `Read Full Plan` → `Read Full Brief` en `FactoryJobPage.swift`, y en `docs/guide/factories.md` sustituir las menciones a *"plan"* que correspondan a un solo job por *"brief"*.
2. **La pastilla de Review no debe salir verde si Review dejó comentarios (`FactoryJobPage.swift`).**
   - Hoy solo comprueba `brokenRules`; debe comprobar también `remarks` de Review (con el cambio 3 del motor) y, si dejó algo para ti, subirlo al bloque de atención.
3. **Restaurar el aviso en requisitos sin comando que no son críticos (`FactoryJobPage.swift`).**
   - Avisar en todos los requisitos sin comando (en ámbar si es crítico, en tono gris discreto si no lo es: `"Nothing checks it: look yourself"`).
4. **Mantener la pista discreta cuando arrancó con su propio brief (`ShipGlanceView.swift` y `FactoryJobPage.swift`).**
   - Cuando `job.brief?.byItself == true`, mostrar una línea discreta junto al resumen (p. ej. `"Started on its own brief · Read it"`) en lugar de omitirlo por completo o sacarlo como alerta amarilla.
5. **Eliminar la condición repetida en la pastilla de checks (`FactoryJobPage.swift`).**
   - Calcular `checksFailed` / `checksNeedLook` una sola vez en variables locales.
6. **Ajustar el estilo de textos al tono llano de Piopio:**
   - `"Verification & details"` → `"Evidence and details"` (sin `&`).
   - `"No automated check — verify manually"` → `"Nothing checks it: look yourself"` (sin raya larga).

---

## Orden de trabajo (un commit limpio por paso, con `docs/guide/factories.md` al día)

1. **Paso 1 · Base limpia en `main`:** aplicar las 6 correcciones sobre los 11 ficheros actuales **e incluir aquí el cambio 3 del motor** (exponer `remarks` de Review en el protocolo y usarlo en la pastilla de Review para que nunca salga verde si Review dejó comentarios), compilar `Piopio.app`, pasar tests afectados y `corepack pnpm web`, y hacer commit.
2. **Paso 2 · Motor (resumen y `make_factory`):** cambios 1 y 5 del motor con sus pruebas unitarias.
3. **Paso 3 · Pantalla 3 (Hilo + Inspector):** sustituir las 4 pestañas de `FactoryPage.swift` por el hilo único + inspector lateral `◨`, con History e Intake como hojas/subpáginas.
4. **Paso 4 · Pantalla 1 (Crear con una frase + Día 0):** creador conversacional en `Factories` y desde proyectos, + cambio 4 del motor (`Turn On` con issues abiertas).
5. **Paso 5 · Pantalla 2 (`Factories` adaptativo) + `Home` tranquilo:** bandeja Master-Detail con diff inline y `Merge ⌘↩` cuando hay pendientes, vista serena cuando hay 0 pendientes (con aviso sin salto automático si llega trabajo nuevo), fila única agrupada en `Home › Waiting on you`, y actualización de `docs/guide/factories.md` donde hoy dice que las paradas salen directamente en Home.
6. **Paso 6 · Dudas con respuestas propuestas:** cambio 2 del motor (`options: string[]`) y botones de respuesta rápida en el hilo y en la bandeja de `Factories`.

---

## Reglas del proyecto que hay que respetar

- **Maquetas antes de cambios visuales:** esperar confirmación del usuario antes de implementar pantallas nuevas.
- **Trabajo directo en `main`**, sin ramas.
- **Un trabajo pesado a la vez, con cerrojo compartido (`lockf -k /tmp/piopio-heavy.lock …`):** suites completas, `pnpm build`, `pnpm test`, `xcodebuild`, `scripts/build-app.sh` van por el cerrojo y en segundo plano. Mientras se trabaja, solo tests afectados (`npx vitest run test/<file>.test.ts` o `scripts/swift-test.sh --filter <Suite>`).
- **Guía de usuario (`docs/guide/factories.md`):** actualizar en el mismo commit de cada cambio visible, comprobada contra el código real y validada con `corepack pnpm web`.
- **No ocultar los inicios de sesión** por suscripción de pi (Anthropic, Copilot, Kimi).
