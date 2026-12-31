# 71 · Comentar lo que ves: mocks y la app web, con el agente

**Propuesta. Diseño elegido el 2026-12-31 (dirección A de los mocks); las decisiones siguen sin confirmar. Nada construido.** Escrita el 2026-12-31, a partir de una petición del usuario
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
