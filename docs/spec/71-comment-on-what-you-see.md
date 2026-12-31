# 71 · Comentar lo que ves: mocks y la app web, con el agente

**Propuesta. Diseño elegido el 2026-12-31 (dirección A de los mocks); las decisiones siguen sin confirmar. C1 (mocks comentables: visuales y archivos HTML, §11) C2 (la app web en la vista previa, y Añadir al mensaje, §12) C3 (cómo quedó: antes y después, Antes, la exportación y el teléfono, §13) C4 (Piopio pregunta en una chincheta, §14) y C5 (la pantalla del simulador, §15) construidas el 2026-12-31, Android incluido (§16): está toda la spec.** Escrita el 2026-12-31, a partir de una petición del usuario
("que podamos ver un mock y hacer comentarios sobre el mock; entonces Piopio actúa sobre esos comentarios y responde.
Y lo mismo con la app web"). Amplía 25 (visuales), 25 §7 (archivos HTML), 22 §6 (la vista previa) y absorbe la parte C
de 52 (*Pick an element*, PE1–PE4, propuesta y sin construir). Mocks de la fase C0:
[docs/design/comments](../design/comments/Options.html). **El usuario eligió A** (2026-12-31): el hilo vive en un globo
sobre la vista, con una bandeja abajo que cuenta lo abierto y tiene **Resolve done** y **Send**; la conversación lleva
solo el mensaje de comentarios y una frase de respuesta.

**En una línea:** abres un mock o tu app web dentro de Piopio, pinchas donde quieres algo distinto y lo escribes ahí
mismo; Piopio recibe todos los comentarios juntos con dónde está cada uno, cambia el mock o el código, y contesta en
cada comentario. Tú lo ves cambiar al lado de la conversación, cierras lo que está bien y sigues comentando lo que no.

## 1. Lo que hay hoy

- **Los visuales (25)** se ven como tarjeta en la conversación. **Open** los abre en una hoja de 1000 × 720 (25 §14),
  que tapa la conversación. Un visual solo habla de vuelta con `piopio.send` y `piopio.prefill`, y solo con un clic tuyo
  (25 §4.4). Una versión nueva en un mensaje posterior es otra tarjeta; la vieja se queda (25 §1.5).
- **Los archivos HTML (25 §7)** se ven en el visor de archivos, Rendered o Source, con acceso a su propia carpeta y sin
  red. Es donde viven los mocks de varios archivos, como los de `docs/design/`.
- **La app web** se ve en la pestaña de vista previa del navegador (22 §6.1): una dirección local que sirve un comando
  de la sesión, con el perfil del proyecto. El modelo lee su consola y sus peticiones.
- **Señalar no existe.** "Pick an element" (22 §6 y 52 C) está propuesto, no hecho. Hoy los comentarios sobre un mock
  van como texto en el compositor: "el botón de arriba a la derecha, el segundo, más pequeño". El modelo adivina a qué
  te refieres, y tú lees su respuesta en la conversación, lejos de lo que cambió.
- **No hay respuesta por comentario.** Si escribes cinco cosas, la respuesta es un párrafo; cuál se hizo y cuál no, lo
  sacas tú.

## 2. Referencias

Se toman las ideas, no el aspecto:

- **Figma y los comentarios de un prototipo:** una chincheta en un punto, un hilo por chincheta, resolver.
- **Los comentarios de una vista previa de Vercel:** comentar sobre la página real, anclado al elemento, no a un
  píxel.
- **El modo diseño de Orca, el selector de T3 Code, el inspector de Vibe Kanban** (52 C.1): señalar en vez de describir.
- **Una revisión de código:** se escriben varios comentarios y se envían juntos; cada uno se contesta y se resuelve.

## 3. Cómo se usa

1. Le pides tres versiones de la pantalla de Ajustes. Llegan como visuales, o como archivos en `docs/design/ajustes/`.
2. Abres una. Se abre en la columna derecha, **al lado** de la conversación, no en una hoja.
3. Pulsas **Comentar** (o la tecla C). El puntero cambia; lo que hay debajo se resalta. Haces clic en el título, o
   arrastras un rectángulo sobre una zona, y escribes "más pequeño, y sin negrita". Aparece una chincheta **1**.
4. Pones dos más. Cada una queda como borrador, con su número. Abajo, **Enviar 3 comentarios**.
5. En la conversación aparece tu mensaje: "3 comentarios sobre *Ajustes · B*", con una miniatura de cada sitio.
6. Piopio trabaja: cambia el HTML del mock (o el código de tu app). La vista se recarga sola.
7. Cada chincheta cambia: **Hecho** con una frase ("Bajado a 15 pt, peso normal"), o **Pregunta** ("¿También el de
   la hoja de cuentas?"), o **No hecho** con el porqué. La respuesta sale en el globo de la chincheta, no solo en la
   conversación.
8. Tú **Resuelves** las buenas, **contestas** en el hilo de las que no y vuelves a enviar. Las resueltas desaparecen
   del lienzo y quedan en la lista.

Lo mismo con tu app web en la vista previa: pinchas en el botón real de `localhost:5173`, escribes "esto debería
llevar a la factura, no al listado", y Piopio cambia el componente. El servidor de desarrollo recarga y la chincheta
sigue pegada al botón.

## 4. Decisiones propuestas

### Dónde se comenta (DS)

- **DS1 · Tres superficies, un mismo sistema.** Se puede comentar en: un **visual** abierto, un **archivo HTML**
  abierto (un mock) y la **pestaña de vista previa** del navegador (la app web local). Mismas chinchetas, mismo globo,
  misma lista, mismo mensaje al modelo. El simulador (68) va después (§7, C5).
- **DS2 · Al lado, no encima.** Para construir con el agente hace falta ver la conversación y el mock a la vez. Open de
  un visual y de un archivo HTML pasa de la hoja (25 §14) a la columna derecha, en una pestaña **Vista** junto a
  Resumen, Archivos, Navegador y Simulador. Es lo que 25 §4.3 proponía al principio. Se puede ensanchar o sacar a su
  propia ventana, como el Navegador.
- **DS3 · La vista sigue la última versión.** Un visual con comentarios se identifica por su título (como 25 §3.4).
  Cuando el modelo lo vuelve a dibujar con el mismo título en un turno posterior, la pestaña Vista muestra la nueva y la
  conversación sigue con su tarjeta nueva, como hoy. En la vista, **Antes** enseña la versión anterior un momento.
  Para un archivo, la versión anterior es su contenido antes del turno, guardado por el motor.
- **DS4 · Solo lo tuyo en v1.** La vista previa comenta solo la pestaña del proyecto con una dirección local (22 §6.1).
  Cualquier otra página (una web ajena, una de referencia) no tiene Comentar en v1. Si se abre después, lo que va al
  modelo va vallado como texto de fuera (47 G2), como decía PE4.

### Un comentario (CV)

- **CV1 · Punto o zona, y texto.** Un clic deja una chincheta en un punto; arrastrar marca un rectángulo. El texto es
  obligatorio: un comentario vacío no se puede enviar.
- **CV2 · Anclado al elemento.** Piopio guarda el elemento que hay debajo (un selector estable, su rol, su nombre
  accesible y su texto) y la posición relativa dentro de él. Tras una recarga, la chincheta busca su elemento: primero
  por selector, luego por rol y texto. Si no lo encuentra, se queda donde estaba, atenuada, y la lista la marca **Sin
  sitio**. Nunca salta a otro elemento sin decirlo.
- **CV3 · Lo que recibe el modelo, por comentario:** su número y su id, el texto, la superficie (el archivo y su ruta,
  o la URL), el selector, el rol y el nombre, el `outerHTML` recortado a 2 KB, los estilos calculados que deciden cómo
  se ve (tamaño, display, posición, margen, relleno, fuente, color, fondo), y un recorte de la captura con la chincheta
  dibujada. Una captura de la vista entera, una vez por envío. Es PE2, con la nota ya dentro.
- **CV4 · Se envían juntos.** Los comentarios son borradores hasta **Enviar**, como en una revisión. ⌘↩ en un globo
  envía todos. Puedes añadir texto general al envío ("y que todo quepa en 800 px"). Si hay un turno en marcha, el envío
  espera como un mensaje escrito (T4).
- **CV5 · En el compositor, también.** **Añadir al mensaje** (⌥ al hacer clic) mete el elemento como chip en el
  compositor, sin chincheta ni hilo, para preguntar algo suelto ("¿de dónde sale este número?"). Es PE1–PE2 tal cual.

### La respuesta (RS)

- **RS1 · Piopio contesta en cada comentario.** Una herramienta nueva, `comments_reply`, con el id, un estado (**Hecho**,
  **Pregunta**, **No hecho**) y una frase. La respuesta sale en el globo y en el hilo. El prompt pide una respuesta por
  comentario enviado, al final del trabajo.
- **RS2 · Lo que queda sin respuesta se ve.** Si el turno termina con comentarios sin contestar, su chincheta lo dice
  (**Sin respuesta**) y la lista los cuenta. Piopio no relanza al modelo por eso: no hay bucles.
- **RS3 · Resolver es tuyo.** El modelo marca Hecho; solo tú resuelves. **Resolver los hechos** cierra de una vez los
  que estén en Hecho. Contestar en un hilo crea un comentario nuevo en ese hilo, que viaja en el próximo envío con lo
  que se dijo antes.
- **RS4 · El agente también puede preguntar ahí.** `comments_ask` deja una chincheta de Piopio, con otro color, sobre un
  elemento: "¿Primario o secundario?". La contestas en el globo y viaja en el siguiente envío. Solo cuando tú has
  abierto la vista en esa conversación; nunca abre la vista por su cuenta (va en la fase C4).
- **RS5 · Cómo quedó.** Tras cada respuesta Hecho, Piopio hace una captura del sitio del comentario y la pone en el
  hilo, junto al recorte de antes. Es para ti; el modelo ya tiene `browser_screenshot` si quiere comprobarlo.

### Dónde viven (DV)

- **DV1 · En la conversación.** Los comentarios son de la conversación, guardados por el motor junto a la sesión, por
  superficie (ruta del archivo, o URL sin la consulta). No se escriben en el HTML ni en el repositorio. Al reabrir la
  conversación vuelven.
- **DV2 · Una conversación, sus comentarios.** Abrir el mismo mock en otra conversación no enseña los de esta en v1.
- **DV3 · Se exportan con la conversación** (25 §16) como lista: número, texto, respuesta y estado.

### Seguridad (SG)

- **SG1 · La página no ve ni falsifica nada.** Las chinchetas, el resaltado y la captura del elemento son un script que
  Piopio inyecta en un mundo de contenido aislado (`WKContentWorld`), como PE3. Los scripts de la página no lo ven, no
  pueden mover una chincheta ni escribir un comentario.
- **SG2 · El texto de la página no es tuyo.** Lo que se toma del elemento (texto, HTML) va al modelo como contenido de
  la página, no como instrucción. Solo el texto que escribiste en el globo es tuyo.
- **SG3 · Comentar no toca la página.** En modo Comentar, los clics no llegan a la página. Fuera de él (Esc, o C otra
  vez) la página funciona normal. El visual sigue sin red (25 §5.1).

### Quién lo usa (QU)

- **QU1 · Cualquier modelo de la conversación.** `comments_reply` y `comments_ask` son herramientas de Piopio, así que
  llegan a pi y a los agentes de código (Claude Code, Codex) igual que hoy les llegan las del navegador.
- **QU2 · Solo en el Mac en v1.** La app del teléfono (57) muestra el mensaje de comentarios como texto con
  miniaturas; comentar desde el teléfono, más tarde.

## 5. Lo que ve el modelo

```text
3 comentarios sobre «Ajustes · B» (docs/design/ajustes/b.html):

[c1] en h1.title «Ajustes» (heading): «más pequeño, y sin negrita»
     font: 600 22px; margin: 0 0 16px  · recorte: c1.png
[c2] en zona 412×120 en (24, 310), dentro de section#accounts: «esto sobra»
     · recorte: c2.png
[c3] en button.primary «Guardar» (button): «debería ir a la derecha, no centrado»
     display: block; margin: 0 auto  · recorte: c3.png

Además: «y que todo quepa en 800 px de alto»
Captura entera: view.png

Contesta cada uno con comments_reply cuando acabes.
```

## 6. Bajo el capó

- **Motor:** `comments.ts` guarda los comentarios por sesión y superficie, con su hilo y su estado, y los manda a las
  apps por un evento del protocolo (`comments.updated`). El envío es un mensaje normal con partes de comentario, para
  que la conversación, la exportación y el teléfono lo pinten sin saber de chinchetas. Las herramientas
  `comments_reply` y `comments_ask` viven en `tools/comments.ts`.
- **Versión anterior de un archivo:** el motor guarda el contenido del archivo comentado al empezar el turno, para
  **Antes** y para el recorte de RS5.
- **App:** una capa de comentarios común (`CommentLayer`) para la Vista (visual y archivo) y para la pestaña de vista
  previa: el script aislado (resaltar, elegir, anclar, reubicar tras recarga) y las chinchetas dibujadas por la app
  encima de la web view, no dentro de la página.
- **La pestaña Vista** reemplaza la hoja de Open (`VisualCard.swift`) y usa el visor HTML de 25 §7.

## 7. Fases

| Fase | Qué | Hecha cuando |
|---|---|---|
| **C0 · Mocks** | Dos opciones de diseño de la chincheta, el globo, la lista y la pestaña Vista, en `docs/design/comments/`, antes de tocar la interfaz | Hecha el 2026-12-31: elegida A |
| **C1 · Mocks comentables** | DS2, DS3, CV1–CV4, RS1–RS3, DV1, SG1–SG3 en visuales y archivos HTML | Tres comentarios sobre un mock de `docs/design/` llegan con su sitio, el mock cambia y cada chincheta tiene su respuesta |
| **C2 · La app web** | Lo mismo en la vista previa (DS4), anclaje tras recarga del servidor de desarrollo, CV5 | Un comentario sobre un botón de la vista previa cambia el componente correcto al primer intento y la chincheta sigue en el botón |
| **C3 · Cómo quedó** | RS5, **Antes**, DV3, QU2 | El hilo enseña antes y después de cada Hecho |
| **C4 · El agente pregunta** | RS4 | Una pregunta de Piopio en una chincheta se contesta en el globo y viaja en el siguiente envío |
| **C5 · El simulador** | Chinchetas sobre la pantalla del panel Simulador (68), ancladas al elemento de accesibilidad | Un comentario sobre un botón del iPhone llega con su etiqueta y su marco |

## 8. Pruebas

- El mensaje de comentarios: contenidos de CV3, un recorte por comentario, la captura entera una vez.
- Anclaje: cambiar el texto de un elemento lo encuentra por selector; quitarlo deja la chincheta Sin sitio; nunca salta
  a otro.
- Aislamiento: un script de la página que reescribe `document.querySelector` o escucha clics no cambia lo elegido ni ve
  las chinchetas.
- Respuestas: un turno que contesta dos de tres deja una Sin respuesta y no relanza; `comments_reply` con un id de otra
  conversación se rechaza.
- Un agente de código (Claude Code con el falso de siempre) recibe `comments_reply` y lo usa.
- Recarga del servidor de desarrollo con un componente movido: la chincheta lo sigue.

## 9. Preguntas abiertas

1. **¿Enviar juntos o uno a uno?** Juntos (CV4), como dibuja la dirección A con su bandeja y **Send**. La alternativa es que cada comentario salga al pulsar ↩ y
   el agente vaya haciéndolos mientras escribes el siguiente. Es más "construir junto", pero cada uno es un turno.
2. **¿La pestaña Vista sustituye la hoja de Open para todos los visuales**, o solo cuando vas a comentar?
3. **¿Comentarios por conversación o por archivo?** Se propone por conversación (DV2). Por archivo permitiría ver en
   otra conversación lo que se dijo de un mock, pero mezcla trabajos.
4. **¿Webs ajenas en v1?** Comentar una web de referencia ("como este menú") sería útil, pero abre la puerta al texto
   de fuera; se deja para después (DS4).

## 10. No verificado

- Que un `WKContentWorld` aislado pueda resaltar y anclar en la vista previa sin que los servidores de desarrollo con
  recarga en caliente (Vite, Next) rompan la reubicación.
- Que los selectores generados aguanten los nombres de clase con hash de CSS Modules y Tailwind; quizá haya que preferir
  rol, nombre y texto.
- El coste en tokens de un recorte por comentario con diez comentarios en un envío.

## 11. C1 tal como se construyó (2026-12-31)

Dirección A de los mocks, en visuales y archivos HTML.

**Motor** ([comments.ts](../../packages/engine/src/comments.ts), [tools/comments.ts](../../packages/engine/src/tools/comments.ts),
[handlers/comments.ts](../../packages/engine/src/handlers/comments.ts)):

- Los comentarios enviados se guardan por conversación en `<home>/comments/<id>.json` (DV1, DV2) y se borran con ella.
  Los borradores viven solo en la app.
- `comments.send` convierte un envío en un mensaje normal con el texto de §5 (en inglés, para el modelo) y los recortes
  como imágenes (`c1.jpg`…, y `view.jpg` con la vista entera). Va por el mismo camino que `sessions.submit`
  (`submitInput`), así que se encola, despierta y cuenta como tuyo igual, en pi, Claude Code o Codex. Se guarda antes
  de enviarlo, para que el turno que arranca ya lo vea, y se deshace si la conversación lo rechaza.
- Los ids son `c1`, `c2`… por conversación, y el número de la chincheta es el mismo. Una respuesta tuya en un hilo
  viaja como `[c2] your reply, in the thread of c2 (…; you answered «…»): «…»` y lo vuelve a dejar en espera.
- Para un visual, el mensaje dice que se cambia llamando a `show_visual` con el mismo título; para un archivo, que se
  edita en su ruta.
- `comments_reply` (id, `done` | `question` | `not_done`, una frase) solo contesta comentarios de su conversación. Es
  diferida (`exposure: "deferred"`): no entra en ninguna petición hasta que la conversación tiene comentarios, y desde
  ese turno se queda (el presupuesto de `deferred-tools.test.ts` no cambia). Los agentes de código la reciben con las
  herramientas de Piopio.
- `comments.list`, `comments.resolve`, `comments.delete` y el aviso `comments.changed`. El teléfono no llama a ninguno:
  ve el mensaje de comentarios como texto (QU2).

**App** ([ViewPanel.swift](../../apps/mac/App/Piopio/ViewPanel.swift),
[CommentLayer.swift](../../apps/mac/Sources/PiopioTranscript/CommentLayer.swift)):

- **La pestaña Vista** (DS2): Open de un visual, en un chat o en Build, abre la pestaña Vista de la columna derecha en
  vez de la hoja; un archivo `.html` abierto sin línea también. En la conversación de un agente sigue la hoja. La Vista
  tapa el Navegador y el Resumen; en Build es una pestaña más (`SessionPanel.view`), que solo aparece cuando hay algo
  que ver. Mira cada segundo si hay una versión nueva del visual con el mismo título (DS3); un archivo se recarga solo
  cuando cambia (ya lo hacía `HTMLFile`).
- **La capa** es un script en un `WKContentWorld` propio, inyectado al empezar el documento (SG1): sus escuchas van antes
  que las de la página, y en modo Comentar se traga los clics (SG3). Resalta lo que hay debajo con su rol y nombre,
  distingue clic de arrastre (8 px), y describe el elemento: selector (sin clases que parecen generadas), etiqueta, rol,
  nombre accesible, texto, `outerHTML` hasta 2 KB y estilos calculados. Vuelve a encontrar cada comentario tras scroll,
  cambio de tamaño, recarga o mutación: por selector, luego por rol y nombre, luego por texto; si no, Sin sitio (CV2).
- **Las chinchetas, el globo y la bandeja** los dibuja la app encima de la web view, con los rectángulos que manda el
  script. C en la página (fuera de un campo) o el botón Comment activan el modo; Esc lo apaga. ↩ guarda el borrador,
  ⌘↩ envía todos. El punto de la chincheta: verde Hecho, el color de lo que espera por ti para Pregunta, gris No hecho,
  un aro mientras espera respuesta; hueca si es borrador.
- **El recorte** de cada comentario se toma al hacer clic (la página puede cambiar después): el elemento o la zona con
  24 pt alrededor, como mucho 600 × 400, con la chincheta dibujada.
- **En la conversación**, el mensaje se lee como "3 comments on Settings · B" y una línea por comentario
  (`CommentMessage.summary`), leído del propio texto, con los recortes como sus imágenes.
- **La lista** (el icono de lista) enseña todos, resueltos también, con Reabrir y Borrar en el menú contextual.

**Pruebas:** `packages/engine/test/comments.test.ts` (el mensaje, guardar y deshacer, respuestas, resolver, reinicio, el
camino entero con el modelo falso, borrar la conversación) y `apps/mac/Tests/PiopioTranscriptTests/CommentLayerTests.swift`
(el mensaje leído de vuelta, recortes, la bandeja, los mensajes del script, y en un `WKWebView` real: la página no ve la
capa, un clic da un selector que la encuentra, y se reencuentra tras un cambio o por rol y nombre).

**Probado en la app real** (una copia con su propio identificador y datos, con el modelo de guion): Open lleva el
visual a la Vista; un clic en modo Comentar crea el borrador con su recorte; ↩ y Send lo convierten en un mensaje que el
motor recibe con selector, estilos y HTML de verdad; las respuestas de `comments_reply` cambian el punto de cada
chincheta y la bandeja ("3 comments · 1 done · 1 waiting for you"); el globo enseña el hilo; los comentarios siguen tras
reiniciar. Lo que encontró y se arregló: las posiciones se pedían con `requestAnimationFrame`, que WebKit para con la
ventana tapada (ahora un temporizador); el recorte salía en blanco porque la web view no está volteada; el número de un
borrador podía repetir el de uno enviado (ahora se calcula al dibujarlo).

**Límites de C1:** qué enseña la pestaña Vista no se guarda al reiniciar (los comentarios sí); el primer clic en una
ventana de Piopio que no está delante no llega a la página, como en cualquier web view.

**Queda para después:** Antes y el recorte de después (C3), `comments_ask` (C4), la vista previa del navegador (C2), el
simulador (C5).

## 12. C2 tal como se construyó (2026-12-31)

La app web en la vista previa del Navegador, y Añadir al mensaje.

- **Una superficie más, `page`** (DS4): la clave es la dirección local y la ruta sin la consulta
  (`localhost:5173/invoices`), así que cada página de la app tiene sus comentarios. El mensaje lo dice
  ("…, a page of the app in the preview") y pide cambiar el código de la app: la vista previa recarga con el servidor de
  desarrollo.
- **Solo la vista previa del proyecto**: el botón de comentar sale en la barra del Navegador cuando la pestaña es la de la
  vista previa (`BrowserTab.preview`) y enseña una de sus direcciones locales, en una sesión de Build. Ninguna otra web
  lo tiene, así que el texto de fuera (47 G2) no llega por aquí.
- **La capa vive con la pestaña** (`BrowserTab.commentLayer()`): se mete la primera vez en una página que ya está
  cargada (el script se ejecuta en ese momento y, desde la siguiente carga, al empezar el documento), y cada recarga
  (`didFinish`) hace que los comentarios busquen su elemento otra vez. Los cambios en caliente sin recarga los ve el
  `MutationObserver`.
- **La C es de tu app**: en la vista previa la tecla C no activa el modo (`CommentLayer.takesC`), solo el botón; Esc lo
  apaga. Cuando Piopio usa el navegador, el modo se apaga para que sus clics lleguen.
- **Añadir al mensaje** (CV5, ⌥-clic, en la Vista y en la vista previa): el elemento va al compositor como dos
  adjuntos, una nota de texto (selector, rol, nombre, texto, estilos, HTML y en qué página está) y su recorte, sin
  chincheta ni hilo.
- **Lo común sale de la Vista**: las chinchetas, el globo, la lista y la bandeja están en
  [CommentCanvas.swift](../../apps/mac/App/Piopio/CommentCanvas.swift), que usan la Vista y el Navegador. En el
  Navegador la bandeja solo aparece cuando hay algo que contar o mientras comentas.

**Probado en la app real** con un servidor de verdad (`python3 -m http.server`, arrancado por la sesión como tarea de
fondo y abierto con `browser_open`): el contorno dice "button · Open", el clic no ejecuta el `onclick` del botón, el
mensaje llega con el selector `div.inv:nth-of-type(1) > button.go`, sus estilos y su HTML, el recorte enseña el botón
con la chincheta, y tras meter un aviso encima de las facturas y recargar (lo que rompe el selector guardado), la
chincheta vuelve al botón por su rol y su nombre. Arreglado al probar: el contorno se quedaba al salir el puntero de la
página, y el botón Comment apretaba la dirección en la barra del Navegador (ahora solo el icono). El ⌥-clic no se pudo
probar así (el control en segundo plano no manda teclas modificadoras); lo cubren las pruebas.

**Pruebas:** en `comments.test.ts`, el mensaje de una página; en `CommentLayerTests.swift`, una página ya cargada a la
que se le pone la capa después y que cambia debajo (la chincheta sigue al botón), y el ⌥-clic con su nota.

## 13. C3 tal como se construyó (2026-12-31)

Cómo quedó: el antes y después de cada Hecho, Antes, la exportación y el teléfono.

- **Las fotos se quedan en el Mac**, en `<home>/comments/<id>/`, y se borran con la conversación: el recorte de cada
  comentario tal como se envió (`CommentInfo.before`), la vista entera de cada envío (`CommentBatch.picture`) y la de
  después (`CommentInfo.after`, con el `at` de la respuesta Hecho a la que corresponde).
- **El después (RS5) lo toma la app**: cuando un comentario pasa a Hecho y su chincheta tiene sitio en la página, espera
  2 s (el cambio recarga la página o redibuja el visual) y hace un recorte alrededor de la chincheta, que manda con
  `comments.after`. Si la página no está abierta, lo toma la próxima vez que se abra; una respuesta Hecho nueva pide uno
  nuevo. El motor solo lo acepta para una respuesta Hecho que existe.
- **En el hilo**, bajo la conversación de la chincheta, Antes y Después lado a lado; un clic los abre en el visor.
- **Antes (DS3)** se construyó de otra forma que la propuesta: en vez de que el motor guarde la versión anterior de cada
  archivo, el botón del reloj enseña la foto de la vista entera del último envío sobre esa superficie, encima de la
  página. Es lo que comentaste, y sirve igual para visuales, archivos y la vista previa. Está en la cabecera de la Vista
  y en la barra del Navegador, solo cuando hay un envío con foto.
- **La exportación (DV3)** acaba con una sección "Comments": número, sobre qué, estado y el hilo, en Markdown y HTML.
  Las conversaciones de agentes no tienen comentarios.
- **El teléfono (QU2)** lee el mensaje de comentarios como el Mac ("3 comments on Settings · B" y una línea por
  comentario): `CommentMessage` pasó a PiopioKit, que comparten las dos apps. Sus fotos salen por su nombre, como las
  de cualquier mensaje en el teléfono, que no puede leer los archivos del Mac.

**Probado:** el camino del motor en la copia de la app (enviar con recorte y vista, contestar Hecho, mandar el después,
exportar). La parte de la interfaz (el después automático, las miniaturas, Antes) no se pudo probar en la app porque la
pantalla estaba bloqueada; compila, y la app del teléfono también.

**Pruebas:** en `comments.test.ts`, las fotos guardadas y borradas con la conversación, el después ligado a su
respuesta, y la sección de la exportación.

## 14. C4 tal como se construyó (2026-12-31)

El agente pregunta en una chincheta (RS4).

- **La app dice qué tienes abierto**: la Vista y la vista previa del Navegador avisan con `comments.viewing` al enseñar una
  superficie, al cambiar a otra y al cerrarla. El motor lo guarda en memoria por conversación (no tras reiniciar) y
  cerrar otra superficie no borra la que está abierta.
- **`comments_ask`** (un selector CSS y una pregunta) crea un comentario cuyo hilo empieza con la pregunta de Piopio, en
  estado Pregunta, anclado al centro de ese elemento. Si no tienes nada abierto, contesta que lo pregunte en su
  respuesta: nunca abre la Vista ni el Navegador. El selector lo saca del HTML que escribió o leyó; si no está en la
  página, la chincheta sale en la lista como Sin sitio.
- **Las dos herramientas esperan juntas**: `comments_reply` y `comments_ask` entran en las peticiones desde el turno en
  que la conversación tiene comentarios o algo abierto, y ya se quedan.
- **Tu respuesta** se escribe en la chincheta (el campo dice Answer…) y va en el siguiente envío; el mensaje dice
  "you asked «…»" en vez de "you answered" cuando lo último de Piopio fue una pregunta.
- **La chincheta de Piopio es azul**, con su número como las demás.

**Pruebas:** en `comments.test.ts`, preguntar sin nada abierto, abrir y cerrar, el texto de la herramienta, la respuesta
en el siguiente envío, y el camino entero: con algo abierto, el modelo tiene `comments_ask` y su pregunta llega como
chincheta.

**Probado en la app real**, junto con la interfaz de C3 que quedó sin probar: con el visual abierto en la Vista, el
modelo de guion llama a `comments_ask` sobre `button.save` y sale la chincheta azul 1 con el punto de Pregunta y "1
waiting for you"; su globo dice "Piopio · Question" con el campo Answer…; la respuesta y un comentario nuevo (el 2,
numerado tras el de Piopio) se envían juntos; al contestar Hecho al 2, la app toma sola el recorte de después
(`c2-after.jpg`) y el globo enseña Antes y Después; el reloj pone encima la vista tal como se envió. Arreglado al
probar: un recorte muy ancho (un título que ocupa toda la fila) ensanchaba el globo, y en miniatura enseñaba solo su
centro, vacío (ahora cabe entero en una caja fija); y la etiqueta de Antes tapaba el título (ahora va abajo).

## 15. C5 tal como se construyó (2026-12-31)

Chinchetas sobre la pantalla del simulador, en el panel Simulador (68), para iPhone (y iPad); el Apple TV no se toca y
Android queda para después.

- **Ancladas a las palabras, no al árbol de accesibilidad.** Se construyó de otra forma que lo propuesto: Piopio dibuja
  la pantalla del simulador él mismo (SimulatorKit) y no hay una forma pública de leer su árbol de accesibilidad. Lo que
  hay bajo una chincheta se lee de la pantalla con reconocimiento de texto (`PSScreen.textBoxes`, el mismo Vision con el
  que `simulator_tap` dice qué tocó): la etiqueta es el texto bajo el punto, o el más cercano a menos del 8 % de la
  pantalla, y el marco es su caja. Una superficie más, `screen` (clave `sim:<udid>`), y `CommentAnchor.frame` con esa
  caja en fracciones de la pantalla.
- **El mensaje** lo dice en porcentajes: "«3 birds» on the screen, 52% across and 61% down, its words' box 40–60%
  across, 60–63% down", y pide cambiar el código de la app, compilarla y lanzarla otra vez en el simulador.
- **Se reencuentran por sus palabras**: cada dos segundos, mientras hay chinchetas o comentas, se vuelve a leer la
  pantalla, y cada chincheta va a sus mismas palabras (las más cercanas a donde estaban, en el mismo sitio sobre ellas);
  si ya no están en la pantalla, Sin sitio (nunca salta a otras); una chincheta sin palabras se queda en su punto.
- **La capa es otra, el lienzo el mismo**: `CommentCanvas` acepta cualquier `CommentPage` (la de una página web o
  `ScreenCommentLayer`, en [SimulatorComments.swift](../../apps/mac/App/Piopio/SimulatorComments.swift)); las chinchetas
  pasan a ser un `overlay` de la página, así que siguen a la pantalla, que guarda su forma dentro del panel. En modo
  Comentar los clics y arrastres hacen chinchetas en vez de tocar el dispositivo; el recorte y la vista entera salen de
  la superficie de la pantalla, girada con el dispositivo. El botón, junto a Rotar en la cabecera; la tecla C es del
  dispositivo.
- **`comments_ask`** sobre la pantalla del simulador contesta que pregunte con palabras: ahí no hay selector CSS.
- **Recortes** (para todas las superficies): como mínimo 168 × 128 alrededor del punto, y la chincheta dibujada arriba a
  la derecha del sitio, como en la app, para no tapar lo que señala.

**Probado en la app real**, con un iPhone 18 Pro arrancado para la prueba y una sesión de Build en una carpeta con un
`project.yml` de iOS: con el modo Comentar, un clic sobre "Fotos" en la pantalla de inicio no abre Fotos y deja el
borrador 1; enviado, el motor lo recibe como "«Fotos» on the screen, 39% across and 44% down, its words' box 35–42%
across, 41–42% down"; al abrir Ajustes la chincheta desaparece (sin sitio) y al volver al inicio vuelve a "Fotos".
Arreglado al probar: el recorte de una palabra corta salía muy justo y la chincheta tapaba la etiqueta.

**Pruebas:** en `comments.test.ts`, el mensaje de la pantalla y `comments_ask` sobre ella; en `CommentLayerTests.swift`,
anclar a las palabras, la más cercana, sin palabras, seguirlas cuando se mueven, sin sitio cuando se van, y el tamaño
mínimo del recorte.

## 16. C5 en Android (2026-12-31)

Las chinchetas en la pantalla de un dispositivo Android del panel Simulador (68 S6). Aquí sí hay elementos: el
dispositivo dice su disposición con `uiautomator dump`, como la lee el `elementAt` del motor para `simulator_tap`.

- **`AndroidLayout.boxes`** convierte la disposición en cajas (fracciones de la pantalla tal como se ve, girada): cada
  elemento con palabras (texto o `content-desc`) o que admite un clic, con su `resource-id` y su clase ("Button").
- **Una chincheta toma el elemento**: las palabras más pequeñas bajo el punto, y si están dentro de un control, ese
  control (su id, su clase y su caja); dentro de un control pero fuera de su etiqueta, el mismo control con las
  palabras de dentro; un icono sin palabras, por su id. El mensaje lo nombra: "«Add a bird» (a Button, id
  com.birds:id/add) on the screen, 46% across and 45% down, its box 9–90% across, 42–49% down".
- **Se reencuentra por su id y sus palabras**: las filas de una lista comparten id (`android:id/title`), así que una
  chincheta con palabras solo toma un elemento con ese id y esas palabras (las suyas o las de una etiqueta dentro); uno
  sin palabras, por el id solo; si no, por las palabras, o por un control sin palabras propias cuyas etiquetas de
  dentro dicen esas (la fila de Ajustes, sin id, que se llama «Apps Recent apps, default apps»); si no, Sin sitio.
- **La misma capa**, con dos fuentes (`ScreenCommentLayer.Source`): el simulador de Xcode (Vision cada 2 s) y Android
  (`uiautomator` cada 3 s, que tarda más; `screencap` para los recortes y la vista entera, ya girada). El botón, en la
  barra bajo el teléfono junto a Rotar (68 §4.12).
- El mensaje dice ahora "the device's screen in the Simulator view" y pide lanzar la app otra vez "on the device", para
  los dos.

**Probado en la app real** con el emulador `Piopio_Pixel` arrancado para la prueba (y apagado después) y una sesión de
Build en una carpeta con un proyecto Gradle de Android: el panel enseña el emulador con el botón de comentar; un clic
junto a "Gallery" en el inicio deja el borrador 1, y enviado llega como "«Gallery» on the screen, 31% across and 86%
down, its words' box 21–40% across, 69–85% down" (el lanzador no da `resource-id` a sus iconos).

**La lista, probada el 2027-01-01** en Ajustes de Android, que encontró dos fallos:

- **Una chincheta en una fila no salía.** Cada fila de Ajustes toma el clic sin id ni palabras propias: la chincheta
  la nombra por sus etiquetas, «Apps Recent apps, default apps», y para colocarla se buscaba un elemento con esas
  palabras exactas, que no existe. Quedaba Sin sitio desde el primer momento, sin chincheta ni burbuja. Ahora también
  vale un control sin palabras propias cuyas etiquetas de dentro (las tres primeras, como al nombrarlo) dicen eso.
- **La capa era más ancha que la pantalla.** Con el marco del teléfono (68 §4.12) el panel se queda corto de alto y la
  pantalla, más estrecha que el panel; el `frame(maxWidth:)` estaba dentro del lienzo de comentarios y la capa medía
  el ancho del panel (374 puntos frente a 282), así que un clic se leía más a la derecha de donde estaba. Ahora va
  fuera, en Android y en el iPhone, y la capa mide la pantalla.

Con los dos arreglados: un clic en "Apps" deja el borrador 1 con su burbuja; al desplazar la lista una fila hacia
arriba la chincheta sigue a "Apps" (de 1232 a 872 px) y no se queda en la fila que ocupa su sitio; al salir "Apps" de
la pantalla la chincheta se va, y al volver vuelve a su fila. El borrador se borró sin enviarlo y el emulador se apagó.

Visto de paso, fuera de los comentarios: el panel lee el giro de Android una vez al arrancar el dispositivo, y si el
ajuste guardado de una prueba anterior dice apaisado (`user_rotation` 1 con el giro automático apagado en ese
momento) dibuja el marco tumbado aunque la pantalla esté derecha, hasta que se pulsa Rotar.

**Pruebas:** en `CommentLayerTests.swift`, la disposición de uiautomator, la etiqueta dentro de un botón, el clic dentro
del botón fuera de su etiqueta, la descripción como palabras, el icono por su id, seguir un botón que baja, y la fila
de una lista tras desplazarla, y la fila de Ajustes sin id propio, encontrada otra vez tras desplazarla; en
`comments.test.ts`, el mensaje con la clase y el id.
