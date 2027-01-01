# 68 · Simuladores: tvOS, Android y el panel del simulador

**Construida, del 2026-12-31 al 2027-01-01.** Hechas todas las fases: S0 (§4.1), la prueba S1 de iOS
([nota](../research/simulator-s1-2026-12-31.md)), S3 en iOS (§4.2), el panel S4 en iOS (§4.3), PN6–PN7 (§4.4), tvOS, S2
(§4.5), Android en el motor, S5 (§4.6), Android en el panel, S6 (§4.7), y la guía S7
([simulator.md](../guide/simulator.md)). Después, la segunda ronda del panel (§4.8–4.9), Solo lectura (§4.10), los
errores al arrancar (§4.11), el marco del móvil (§4.12), el menú de dispositivos (§4.13) y la prueba con un agente real
en Android, que arregló el proxy de Java (§4.14), y en iPhone (§4.15); `simulator_run` enciende el dispositivo si está apagado (§4.17). Siguen abiertas las preguntas de §5. Escrita el 2026-12-30. Amplía PAR9 (09), el `piopio-simulator` de 05 §4 y SM7 (52).

**En una línea:** el agente compila y prueba apps de iPhone, Apple TV y Android con las mismas herramientas. Lo que hace
se ve en vivo en un panel **Simulador** a la derecha de la conversación, donde tú también puedes tocar, como en el panel
del Navegador.

## 1. Lo que hay hoy

- **Solo iOS.** Las herramientas `simulator_*` ([simulator-tools.ts](../../packages/engine/src/tools/simulator-tools.ts))
  usan `xcrun simctl` y `xcodebuild`. Aparecen en una sesión de Build, en un Mac, si `isIosProject` encuentra
  `SDKROOT = iphoneos`, un `project.yml` que nombre iOS o un `Package.swift` con `.iOS(`, en la carpeta o un nivel por
  debajo. Los agentes de código las reciben sin `simulator_build`.
- **tvOS, a medias y sin querer.** `parseDevices` lee todos los runtimes, así que un Apple TV sale en la lista y se
  puede arrancar o instalar un `.app` ya compilado si se nombra. Pero un proyecto solo de tvOS no recibe las
  herramientas, `simulator_build` tiene fijados `platform=iOS Simulator` y `-iphonesimulator`, y el dispositivo por
  defecto siempre es un iPhone.
- **Android, nada.** Ni `adb` ni `emulator`. Gradle solo aparece como ejecutable que se reconoce (`policy.ts`) y con sus
  cachés en el sandbox. El filtro de red ([network-filter.ts](../../packages/engine/src/network-filter.ts)) deja pasar
  Maven Central y Gradle, pero no `dl.google.com` ni `maven.google.com`, de donde salen el Android Gradle Plugin y
  AndroidX. Hoy, una compilación de Android en el sandbox fallaría al bajar dependencias.
- **No se ve en vivo.** El agente ve capturas (`simctl io screenshot`, reducidas a 1400 px) al arrancar, lanzar o abrir
  un enlace. Tú ves la ventana del Simulator de Apple, fuera de Piopio. El panel derecho de una sesión
  (`SessionPanel` en `BuildViews.swift`) tiene Summary, Files y Browser, pero no simulador.
- **No toca la pantalla.** `simctl` no puede tocar. El agente toca con el uso del ordenador (23) sobre la app
  Simulator, si está activado. Si no, te dice qué tocar.
- **Nunca se había probado en real** hasta S0 (§4.1). PAR9 se construyó con un `xcrun` falso. Este Mac tiene el runtime
  de iOS 27.3, pero no el de tvOS ni el SDK de Android.

## 2. La referencia: el panel de simulador de Claude

La app de escritorio de Claude tiene una pestaña **Simulador de iOS** en su panel derecho, junto a la conversación:

- un selector de dispositivo arriba ("iPhone 17 · iOS 27.3") y menús Edición, Dispositivo y Ver;
- la pantalla en vivo, dentro de un marco de teléfono, con zoom;
- una barra abajo: Inicio, girar, captura, grabar vídeo, señalar y anotar;
- la conversación sigue a la izquierda, con los pasos del agente ("Compilando la app para el simulador…").

Se toman las ideas, no su aspecto. En concreto, nada del arte del marco de Apple ni de Claude: el marco de Piopio es un
rectángulo redondeado propio.

## 3. Decisiones propuestas

### Plataformas (PL)

- **PL1 · Un solo juego de herramientas.** Se mantienen los nombres `simulator_*`. El dispositivo decide qué hay
  debajo: `simctl` para Apple, `adb` y `emulator` para Android. `simulator_devices` los lista juntos, cada uno con su
  plataforma ("iPhone 17 · iOS 27.3", "Apple TV 4K · tvOS 27.3", "Pixel 9 · Android 16 · apagado"). El modelo aprende
  un solo vocabulario.
- **PL2 · Detección.** `isIosProject` pasa a `projectPlatforms(cwd)`, que devuelve un conjunto, con las mismas reglas de
  "aquí o un nivel por debajo":
  - **iOS:** como hoy.
  - **tvOS:** `SDKROOT = appletvos` en un `.xcodeproj`, `tvOS` en un `project.yml`, o `.tvOS(` en un `Package.swift`.
  - **Android:** un `settings.gradle` o `settings.gradle.kts` con un `build.gradle(.kts)` que aplique
    `com.android.application`. Cubre también Flutter y React Native, que guardan su app Android en `android/`.

  Las herramientas aparecen si el conjunto no está vacío. La sección del prompt nombra solo las plataformas del proyecto.
- **PL3 · watchOS y visionOS, fuera por ahora.** Ver §5.

### tvOS (TV)

- **TV1 · Compilar.** `simulator_build` recibe `platform` (`ios` | `tvos` | `android`). Por defecto, la única
  plataforma del proyecto; si hay varias, iOS. Para tvOS: `-destination 'generic/platform=tvOS Simulator'` y productos
  en `<Configuración>-appletvsimulator`.
- **TV2 · Dispositivo por defecto.** Con `platform: tvos` (o un `.app` de tvOS), el Apple TV encendido, si no el más
  nuevo. `pickDevice` deja de suponer siempre un iPhone: usa la plataforma del `.app` (`DTPlatformName` en su
  `Info.plist`).
- **TV3 · El mando, no toques.** tvOS no se toca: se navega con el mando. `simulator_press` (IN1) acepta `up`, `down`,
  `left`, `right`, `select`, `menu`, `home` y `play_pause`. El panel muestra un mando en pantalla para ti (PN3).

### Android (AN)

- **AN1 · El SDK es tuyo.** Piopio usa el SDK de Android que ya tengas: `ANDROID_HOME`, `ANDROID_SDK_ROOT` o
  `~/Library/Android/sdk`. Nunca baja el SDK ni imágenes del sistema por su cuenta. Si falta, lo dice: "Instala Android
  Studio y crea un dispositivo en Device Manager".
- **AN2 · Dispositivos.** `emulator -list-avds` para los creados y `adb devices -l` para los encendidos. Arrancar:
  `emulator -avd <nombre> -no-snapshot-save` y esperar a `sys.boot_completed`. Ver SP0 para el modo sin ventana.
- **AN3 · Compilar.** `./gradlew :<módulo>:assembleDebug`, confinado como los comandos de la sesión, igual que
  `xcodebuild`. El módulo por defecto es el que aplica `com.android.application`. Sin wrapper (`gradlew`), falla y pide
  uno: Piopio no adivina versiones de Gradle. El APK está en `<módulo>/build/outputs/apk/<variante>/`; el paquete se lee
  con `apkanalyzer manifest application-id` del SDK. Flutter y React Native compilan con sus propios comandos
  (`flutter build apk`…) y le pasan el APK a `simulator_run`, como hoy los agentes de código con el `.app`.
- **AN4 · El filtro de red.** Se añaden `dl.google.com` y `maven.google.com` a los dominios permitidos (Android Gradle
  Plugin, AndroidX).
- **AN5 · Ejecutar, enlaces y log.**
  - `simulator_run`: `adb install -r`, `am force-stop` y lanzar la actividad principal (`cmd package resolve-activity
    --brief`).
  - `simulator_open_url`: `am start -a android.intent.action.VIEW -d <url>`.
  - `simulator_logs`: `adb logcat -d` desde hace N minutos, filtrado por el `pid` de la app.
  - Capturas: `adb exec-out screencap -p`.
- **AN6 · Android TV.** Un AVD con imagen de TV es Android con mando: `simulator_press` usa los `KEYCODE_DPAD_*`.
- **AN7 · Qué se confina.** Como con `simctl`, `adb` y `emulator` son herramientas del SDK sobre dispositivos de Google
  y van directas desde el motor. `gradlew` ejecuta el código del proyecto, así que va confinado.

### Tocar y escribir (IN)

- **IN1 · Herramientas de entrada para todas las plataformas.** `simulator_tap(x, y)`, `simulator_swipe(x1, y1, x2,
  y2)`, `simulator_type(text)` y `simulator_press(key)`. Las coordenadas son píxeles de la última captura, como en el
  uso del ordenador. Cada una devuelve una captura nueva. Por debajo:
  - **Android:** `adb shell input tap | swipe | text | keyevent`. No hace falta ningún permiso.
  - **iOS y tvOS:** el camino que elija SP0. Ninguno pasa por el uso del ordenador general. Construido en iOS con el
    privado (§4.2).
- **IN2 · Solo dentro del simulador.** Estas herramientas solo actúan sobre la pantalla del dispositivo, nunca sobre el
  resto del Mac. Por eso no exigen tener activado el uso del ordenador (23). Como construido: van como los clics del
  Navegador, permitidas en todos los modos menos Solo lectura, donde preguntan.

### El panel (PN)

- **PN1 · Dónde.** Una pestaña **Simulador** en el panel derecho de la conversación (`SessionPanel.simulator`), junto a
  Summary, Files y Browser. Solo en conversaciones que tengan las herramientas, incluidas las de agentes de código. Se
  abre sola la primera vez que el agente arranca o lanza algo en un simulador, como el Navegador (22 §5). También desde
  el menú + del composer ("Abrir simulador"). Mismas reglas de ancho que el Navegador.
- **PN2 · Qué hay.**
  - **Arriba:** el selector de dispositivo, agrupado por plataforma (iPhone, iPad, Apple TV, Android), con su estado
    (apagado, arrancando, encendido) y Arrancar o Apagar.
  - **En medio:** la pantalla en vivo dentro de un marco propio, con zoom (ajustar, 50 %, 100 %).
  - **Abajo:** Inicio, Atrás (solo Android), girar, claro u oscuro (`simctl ui appearance`, `cmd uimode night`) y
    Captura, que adjunta la imagen al composer. Grabar vídeo, más adelante.
- **PN3 · Lo puedes usar.** Clic es tocar, arrastrar es deslizar, y lo que escribes con el panel enfocado va al
  dispositivo. En tvOS y Android TV, un mando en pantalla y las flechas del teclado. La misma barra que el Navegador
  dice quién lo usa: **Piopio está usando el simulador · Parar** o **Lo estás usando tú · Devolver**.
- **PN4 · Solo se transmite si se ve.** Unos 30 fotogramas por segundo con el panel visible, nada con el panel cerrado
  o la ventana oculta. Al modelo le siguen llegando capturas sueltas, no el vídeo.
- **PN5 · En el transcript.** Los pasos del simulador se pliegan en una línea por tramo de trabajo, como los del
  Navegador: "Usó el simulador · iPhone 17 · 6 pasos · 41 s". Abierta, cada paso es una frase ("Tocó en Añadir") con su
  miniatura.
- **PN6 · Un dispositivo, una conversación.** El simulador es de todo el Mac. Una conversación reserva el dispositivo
  que arranca o usa. Otra que lo pida recibe uno libre del mismo tipo o, si no hay, una pregunta. La reserva se suelta
  al archivar la conversación o tras 30 minutos sin usarlo.
- **PN7 · Apagar lo que encendió.** Piopio apaga los dispositivos que arrancó él cuando suelta la reserva. Un emulador
  de Android ocupa varios GB de memoria. Los que ya estaban encendidos se quedan como estaban.
- **PN8 · Bocetos antes de construir.** Dos opciones para elegir:
  - **A**, como la referencia: dispositivo centrado con marco y la barra debajo.
  - **B**, la pantalla de borde a borde, sin marco, con los controles en la cabecera, para paneles estrechos.

### Ver la pantalla y tocarla en iOS (SP)

- **SP0 · Una prueba decide el camino.** Hay dos candidatos para iOS y tvOS:
  1. **ScreenCaptureKit sobre la ventana del Simulator de Apple y eventos enviados a esa ventana.** API pública, que
     ya usa `PiopioComputer`. Necesita el permiso de grabación de pantalla y la ventana abierta (puede estar tapada,
     no minimizada). Riesgo: que los eventos no lleguen bien a una ventana que no está delante.
  2. **Los frameworks privados de CoreSimulator** (la superficie de la pantalla y los eventos HID del dispositivo), como
     hacen `idb` y otras herramientas. Sin ventana ni permisos, y más fluido. Riesgo: API privada que puede romperse
     con cada Xcode. Piopio se distribuye fuera de la App Store, así que es posible.

  Propuesta: empezar por el 1. El 2 solo si el 1 no sirve para tocar con la ventana detrás.

  **Medido en S1 (2026-12-31, [nota](../research/simulator-s1-2026-12-31.md)):** el 2 funciona entero en Xcode 27.3,
  sin ventana ni permisos. 20 de 20 toques llegaron, y también los deslizamientos, las teclas y el botón de inicio.
  Cada mensaje tarda menos de 1 ms, y hay 53 fotogramas por segundo con avisos de cambio, con un JPEG en 5 ms. El 1
  necesita accesibilidad y grabación de pantalla, y para tocar la ventana delante y el puntero de verdad. No se pudo
  medir sin dar esos permisos. **Decidido el 2026-12-31: el 2**, en un ayudante que viaja con la
  app, con una prueba real que avisa si un Xcode lo rompe (ya cambió el mensaje de toque respecto a idb), y el uso
  del ordenador de reserva.

  Para Android, el emulador ya ofrece su interfaz gRPC (`-grpc`, la que usa el emulador integrado de Android Studio):
  fotogramas en vivo y eventos de toque sin ventana (`-qt-hide-window`). Si falla, quedan `screencap` y `input`, más
  lentos.

## 4. Fases

| Fase | Qué | Hecho cuando |
|---|---|---|
| S0 | Probar PAR9 de verdad en iOS 27.3 (el runtime ya está) y arreglar lo que falle | Un agente compila, lanza y mira una app de ejemplo de iPhone |
| S1 | Prueba SP0: los dos caminos de iOS y el gRPC de Android | Un informe con latencia, fiabilidad de los toques y permisos, y el camino elegido. **iOS hecho el 2026-12-31** ([nota](../research/simulator-s1-2026-12-31.md)); en Android no hizo falta: S6 usa screenrecord y `input` (§4.7) |
| S2 | tvOS: PL2, TV1–TV3 (`simulator_press` con teclas) | Un proyecto solo de tvOS compila, se lanza y se navega con el mando. **Hecho el 2026-12-31** (§4.5) |
| S3 | IN1–IN2 en iOS y tvOS | El agente toca y escribe sin el uso del ordenador activado. **iOS hecho el 2026-12-31** (§4.2); tvOS con S2 |
| S4 | El panel, primero con bocetos (PN8), para iOS y tvOS | Ves al agente usar el iPhone en vivo y puedes tomar el control. **iOS hecho el 2026-12-31** con la opción B (§4.3) |
| S5 | Android: AN1–AN7 e IN1 con `adb` | Un proyecto Android nativo compila con `gradlew`, se instala, se lanza y se toca. **Hecho el 2026-12-31** (§4.6) |
| S6 | Android en el panel, con gRPC | Igual que S4 con un Pixel. **Hecho el 2026-12-31** (§4.7), con screenrecord en vez de gRPC |
| S7 | Artículo de la guía (`docs/guide/`) sobre probar apps en simuladores | Listado en `docs/guide/README.md` y `corepack pnpm web` pasa. **Hecho el 2026-12-31** ([simulator.md](../guide/simulator.md)) |

Cada fase actualiza 05 §4 y la fila PAR9 de 09.

### 4.1 S0, hecha el 2026-12-31

`packages/engine/test/simulator-real.test.ts` llama a las siete herramientas contra un simulador real, con
`xcodebuild` confinado como en una sesión de Build. Solo se ejecuta con `PIOPIO_REAL_SIMULATOR=<dispositivo>` y va por el
cerrojo compartido. Pasó en un iPhone 18 Pro con iOS 27.3 y una app SwiftUI con `@Observable`. Lo que falló y se arregló:

| Qué fallaba | Por qué | Arreglo |
|---|---|---|
| `xcodebuild` no resolvía paquetes ("sandbox_apply: Operation not permitted") | Los comandos que lanza el propio motor (`projectCommandLine`: la compilación del simulador, la comprobación tras editar, las pruebas de una fábrica) se confinaban sin los envoltorios de `swift` y `xcodebuild` que apagan su propio sandbox | `projectCommandLine` usa `sandboxShims()`, como los comandos de la sesión |
| No se leían los esquemas | Xcode imprime avisos antes del JSON de `-list -json`, y uno trae llaves (`{number = 1, name = main}`) | `listedSchemes` lee el bloque JSON por sus líneas |
| Las macros (`@Observable`) no compilaban ("swift-plugin-server produced malformed response") | El compilador abre un sandbox para el servidor de macros | El envoltorio de `xcodebuild` añade `OTHER_SWIFT_FLAGS=$(inherited) -disable-sandbox`, antes de tus argumentos. Vale también para el `xcodebuild` del propio agente |
| La foto tras lanzar salía en blanco, y en negro tras abrir un enlace | La pausa fija de 1,5 s era corta en el primer arranque | Fotos cada 500 ms hasta tres iguales, 10 s como mucho, sin contar la barra de estado (sus puntos de señal se mueven). Si no se para, el resultado lo dice |
| Los `print` de la app no salían en `simulator_logs`, y salían cientos de líneas del sistema | `print` no va al log unificado | `simulator_run` lanza con `--stdout` y `--stderr` a archivos en `~/Library/Caches/Piopio/simulator-output` (el simulador no crea archivos en `/tmp` ni en `/var/folders`) y `NSUnbufferedIO=YES`. El log se filtra a lo que escribe el código de la app y a los fallos |

**Sin resolver:** la app de iPhone del propio repo (`apps/ios`) no compila en este Mac porque Xcode 27.3 no exporta su
icono de Icon Composer (`AppIcon.icon`: "Icon export exited with status 255"). Pasa también fuera del sandbox y desde tu
terminal, así que no es de Piopio.

### 4.2 S3 en iOS, hecha el 2026-12-31

Con el camino privado de SP0, sin dar por hecha ninguna versión de Xcode ni de macOS.

- **`piopio-sim`** ([main.m](../../apps/mac/App/SimulatorInput/main.m)), un `tool` del proyecto de Xcode que viaja con la
  app como `piopio-fm`. Su ruta llega al motor por `PIOPIO_SIM`, que ponen `EngineController` y `EngineLauncher`.
  Recibe una orden por línea (`tap`, `swipe`, `key`, `button`) y contesta otra.
- **Lo que no da por hecho:**
  - el Xcode es el de `xcode-select` (o `DEVELOPER_DIR`), no `/Applications/Xcode.app`;
  - SimulatorKit se busca en `Contents/SharedFrameworks` (Xcode 27) y en `Contents/Developer/Library/PrivateFrameworks`
    (versiones anteriores);
  - el cliente HID tiene nombre de Swift o de Objective-C;
  - las fracciones del toque se buscan dentro del mensaje que hace el propio Xcode. Si ya trae las dos cargas, se envía
    tal cual ("complete", Xcode 27.3); si trae una, se añade la segunda como hace idb ("assembled", sin probar: no hay
    otro Xcode en este Mac).

  Un Xcode que no encaje se rechaza al arrancar, con el motivo, y el agente pasa al uso del ordenador.
- **En el motor** ([simulator-input.ts](../../packages/engine/src/tools/simulator-input.ts)): un `piopio-sim` por
  dispositivo para todas las sesiones, arrancado con el primer toque y cerrado tras 10 minutos sin usarse.
- **Las herramientas:** `simulator_tap`, `simulator_swipe`, `simulator_type` y `simulator_press`. Los puntos son
  píxeles de la última foto de ese simulador que vio el modelo; si aún no vio ninguna, se hace una para saber el tamaño.
  Cada una devuelve la pantalla cuando se para. Sin `piopio-sim` no aparecen, y el prompt manda al uso del ordenador,
  como antes.
- **Escribir:** letras, cifras, espacios, saltos de línea y tabuladores van tecla a tecla (las mismas en cualquier
  distribución de teclado). Lo demás (símbolos, acentos, ñ, emoji) se pega con `simctl pbcopy` y ⌘V. Dos cosas salieron
  en real:
  - `simctl` lee el texto en MacRoman si no hay locale, y un motor que arranca la app no lo tiene. Se le pasa
    `LC_ALL=en_US.UTF-8`.
  - iOS pega un momento después, así que lo tecleado justo detrás quedaba delante. Se esperan 400 ms tras ⌘V.
- **La prueba real** (`test/simulator-real.test.ts`, con la app de ejemplo `test/fixtures/simulator-birds`) toca su
  botón tres veces, escribe "Ana Ñu" y pulsa Retorno. Comprueba en el log de la app "birds: 3" y "name: Ana Ñu". Pasó en
  Xcode 27.3. Es la que avisa si un Xcode nuevo rompe los toques.

### 4.3 S4 en iOS, hecha el 2026-12-31

Opción **B** de los bocetos ([docs/design/simulator-panel](../design/simulator-panel/README.md)), elegida ese día.

- **`PiopioSimulator`** ([apps/mac/Sources/PiopioSimulator](../../apps/mac/Sources/PiopioSimulator/include/PiopioSimulator.h)),
  una biblioteca en Objective-C del paquete Swift, guarda todo lo que no da por hecha ninguna versión de Xcode (§4.2):
  los dispositivos, la superficie de la pantalla con aviso de cada fotograma (la llamada de Xcode 27 o las dos
  antiguas), y toques, teclas y botones. La usan el panel y `piopio-sim`, que se queda en el bucle de órdenes.
- **El panel** ([SimulatorPanel.swift](../../apps/mac/App/Piopio/SimulatorPanel.swift)) es una vista más de la columna
  derecha (`SessionPanel.simulator`, icono `iphone`). Solo aparece en sesiones de Build de un proyecto de iOS, la misma
  regla que da las herramientas al motor. Se abre sola cuando aparece un paso nuevo que arranca, lanza o abre un
  enlace en un simulador.
  - **La pantalla:** la superficie de SimulatorKit va directa a una capa, de borde a borde, con radio 7 y una línea fina
    como la página del Navegador, y nunca más grande que la mitad de los píxeles del dispositivo. Solo se transmite con
    la vista en una ventana (PN4).
  - **La cabecera:** el dispositivo como texto con su menú agrupado por tipo, su estado y su versión; Inicio, Foto al
    mensaje (la añade al composer como una imagen pegada), Más (claro u oscuro, apagar, abrir en Simulator) y cerrar.
  - **Quién lo usa:** "Piopio is using the simulator · Stop" mientras el turno corre y su último paso es del simulador,
    con el tinte del Navegador. Un clic o una tecla en el panel para el turno y pone "You're using it · Hand back".
  - **El dispositivo:** sigue al último que nombran los pasos del agente ("… on iPhone 18 Pro."), hasta que eliges otro.
    Sin ninguno, el iPhone encendido o el primero de la lista, como el motor.
  - **Estados:** apagado (Start), sin simuladores y no se puede mostrar (con el motivo y Abrir en Simulator).
- **Probado en real** con la app de ejemplo: la pantalla se ve en vivo, y tres toques de `piopio-sim` con la app
  abierta pasaron a "3 birds" en el panel sin hacer nada. También se probó el estado apagado.
- **Falta:**
  - ~~tocar y escribir con tu ratón y tu teclado en el panel, y la barra con un agente real~~, probado en Android
    (§4.14);
  - ~~Girar, que no está en SimulatorKit por la misma vía~~, hecho (§4.9);
  - ~~reservar el dispositivo por conversación (PN6) y apagar lo que encendió Piopio (PN7)~~, hecho (§4.4);
  - los pasos plegados con miniaturas en el transcript (PN5);
  - ~~tvOS y su mando (con S2)~~, hecho (§4.5).

### 4.4 PN6 y PN7, hechas el 2026-12-31

- **Las reservas** ([simulator-holds.ts](../../packages/engine/src/tools/simulator-holds.ts)) van en
  `~/Library/Caches/Piopio/simulator-holds.json`, para que sobrevivan a un reinicio del motor y el panel las lea. Cada
  una guarda el dispositivo, la conversación, si Piopio lo encendió para ella y cuándo la usó por última vez.
- **Reservar.** Una conversación reserva el dispositivo que arranca (`simulator_boot`) o sobre el que actúa
  (`simulator_run`, `simulator_open_url`, tocar, deslizar, escribir y pulsar). Mirar (`simulator_screenshot`,
  `simulator_logs`, `simulator_devices`) no reserva y se puede hacer con cualquiera.
- **Elegir.** Sin nombrar un dispositivo, una conversación usa el suyo (el encendido primero) o uno libre. Si nombra
  uno que tiene otra, o no queda ninguno libre, la herramienta lo rechaza y le dice que use otro o pregunte.
  `simulator_devices` marca cada uno como "yours" o "in use by another conversation".
- **Soltar.** La reserva se suelta al borrar la conversación (Piopio no archiva conversaciones) o tras 30 minutos sin
  usarla. El motor lo revisa al abrir la primera sesión con el simulador y después cada minuto mientras corre.
- **Apagar (PN7).** Al soltarla, Piopio apaga lo que `simulator_boot` encendió para esa conversación. Lo que ya estaba
  encendido, o lo que encendiste tú desde el panel, se queda como estaba.
- **En el panel:** el menú de dispositivos dice "in another conversation" en los que tiene otra, y sin elegir nada el
  panel muestra el dispositivo que tiene su conversación.
- **Probado en real:** la prueba encendió el iPhone 18 Pro con `simulator_boot` para una conversación, lo usó, lo soltó
  y quedó apagado.

### 4.5 S2, tvOS, hecha el 2026-12-31

Con el runtime tvOS 27.3 (arm64, 3,89 GB) bajado con `xcodebuild -downloadPlatform tvOS -architectureVariant arm64`.

- **Detección (PL2).** `projectPlatforms` devuelve iOS, tvOS o los dos: `SDKROOT = appletvos`, `tvOS` en un
  `project.yml` o `.tvOS(` en un `Package.swift`. `isIosProject` pasa a querer decir "compila para un simulador", así
  que un proyecto solo de tvOS también recibe las herramientas y la vista Simulador.
- **Compilar (TV1).** `simulator_build` acepta `platform`. Si no se indica, usa la del dispositivo nombrado, y si
  tampoco hay, la del proyecto (iOS si compila para los dos). Destino `tvOS Simulator`, productos en
  `-appletvsimulator`.
- **Elegir (TV2).** `pickDevice` elige por plataforma, y en tvOS vale cualquier Apple TV. `simulator_boot` acepta
  `platform`, y `simulator_run` lee `DTPlatformName` del `.app` para llevar una app de tvOS a un Apple TV. Las reservas
  de PN6 se filtran por plataforma.
- **El mando (TV3), medido en tvOS 27.3.** El simulador traduce el teclado al mando: las flechas mueven el foco,
  Retorno selecciona, Esc es Menu, Espacio es Play/Pause, y el botón Inicio de SimulatorKit lleva a la pantalla de
  inicio. `simulator_press` gana `select`, `menu` y `play_pause`. `simulator_tap` y `simulator_swipe` se niegan en un
  Apple TV y dicen qué usar. El prompt añade una línea para tvOS.
- **El panel.** Los proyectos de tvOS también tienen la vista. Sin nada elegido, muestra el iPhone o el Apple TV
  encendido. Debajo de la pantalla de un Apple TV hay un mando (estado S3 de los bocetos): flechas, seleccionar, Menu,
  Play/Pause e Inicio. Las flechas, Retorno, Esc y Espacio del teclado también valen con el panel enfocado.
- **Probado en real** (`PIOPIO_REAL_TV`, con la app de ejemplo `test/fixtures/simulator-tv`): compila para tvOS dentro
  del sandbox, la lanza en el Apple TV, mueve el foco a la derecha dos veces y a la izquierda una, selecciona, pulsa
  Play/Pause y Menu, y el log de la app muestra "focus: Three", "pressed: Two", "play/pause" y "phase: background". El
  toque se rechaza, y al soltar la reserva el Apple TV que encendió quedó apagado. El panel se vio en vivo con el Apple
  TV y su mando.

### 4.6 S5, Android en el motor, hecha el 2026-12-31

Con el SDK que se instaló ese día (con tu aceptación de la licencia en el chat): OpenJDK 21 y Gradle de Homebrew, las
command-line tools de Google y, con `sdkmanager`, `platform-tools`, `emulator` 37, `platforms;android-35`,
`build-tools;35.0.0` y la imagen AOSP arm64 de Android 35, en `~/Library/Android/sdk`.

- **El backend** ([android.ts](../../packages/engine/src/tools/android.ts)): `androidSdk()` busca `ANDROID_HOME`,
  `ANDROID_SDK_ROOT` o `~/Library/Android/sdk`, y nunca descarga nada (AN1).
  - **Los dispositivos virtuales** salen de `emulator -list-avds`. Los encendidos se reconocen con `adb devices` y `adb emu
    avd name` (AN2).
  - **Arrancar** lanza `emulator -avd … -no-snapshot-save -no-boot-anim` aparte y espera a `sys.boot_completed`.
  - **Lo demás va por `adb`:** instalar (`install -r`), lanzar (`resolve-activity` y `am start`), enlaces (`am start -a
    VIEW`), capturas (`screencap` y `pull`), log (`logcat --pid` del proceso de la app; un `println` es `System.out`),
    tocar (`input tap` en píxeles, sacados de `wm size`), deslizar, escribir (`input text`, solo ASCII: lo demás se
    rechaza y se explica) y teclas (`keyevent`, con `back` además de las de iOS) (AN5, AN6).
- **En las herramientas** (PL1): los dispositivos de Android salen en `simulator_devices` como `android:<AVD>`, junto a
  los de Xcode. `simulator_boot`, `simulator_build` y `simulator_run` aceptan `platform: "Android"` o un `.apk`; el
  resto elige por dispositivo. Las reservas de PN6 y PN7 valen igual (apagar es `adb emu kill`). El prompt añade una
  línea para Android cuando el proyecto compila para Android, y tocar y escribir están ahí aunque no haya `piopio-sim`.
- **Compilar** (AN3): `./gradlew --no-daemon :<módulo>:assembleDebug` del módulo que aplica `com.android.application`,
  confinado como los comandos de la sesión, con `JAVA_HOME` (el de la variable, el de `java_home`, el de Android Studio
  o el de Homebrew) y `ANDROID_HOME`. Sin wrapper, falla y lo dice.
  - **Gradle en el sandbox:** "Could not initialize native services", porque Gradle escribe bibliotecas nativas en
    `~/.gradle/native` y cualquier Gradle las carga después sin confinar (por eso no están en `HOME_CACHES`, auditoría
    H-7). Las compilaciones confinadas usan su propio `GRADLE_USER_HOME` y `ANDROID_USER_HOME` en
    `~/Library/Caches/Piopio/sandbox`, que el sandbox ya deja escribir, y tu Gradle sigue con el tuyo.
  - **AGP quiere instalar sus `build-tools`** por defecto si no están, y desde el sandbox no puede. El fallo se le
    devuelve entero al agente (el bloque "What went wrong"), para que fije `buildToolsVersion` a una instalada o te lo
    pida.
- **El filtro de red** (AN4) deja pasar `dl.google.com` y `maven.google.com`.
- **El emulador necesita espacio:** con la imagen de Android 35, el emulador 37 exige una partición de datos de 6 GB y
  7,2 GB libres antes de arrancar, aunque el AVD pida menos. En este Mac hubo que borrar el iPhone 18 Pro, con tu OK,
  para conseguirlos.
- **Probado en real** (`PIOPIO_REAL_ANDROID`, con la app de ejemplo `test/fixtures/simulator-android`, en Java, sin
  AndroidX ni Kotlin): arranca el emulador, compila en 10 s dentro del sandbox, instala y lanza. Tres toques dan
  "birds: 3"; escribe "Ana Nu" y Retorno da "name: Ana Nu"; "ñ" se rechaza; el enlace `birds://nest` llega como "link:
  birds://nest"; Atrás funciona. Al soltar la reserva, el emulador que encendió se apagó.
- ~~**Falta, en S6:** Android en el panel~~, hecho (§4.7).

### 4.7 S6, Android en el panel, hecha el 2026-12-31

Dentro del diseño B ya elegido (PN2 ya preveía Atrás solo en Android), sin bocetos nuevos.

- **Por qué no gRPC.** Medido en el emulador: `screencap -p` tarda de 1,3 a 1,7 s por foto, y en crudo pesa 10 MB
  (de 0,2 a 0,8 s). El gRPC del emulador va en HTTP/2 sin cifrar, que URLSession no habla, y traería una dependencia de
  gRPC. `adb exec-out screenrecord --output-format=h264 --time-limit 0 -` da un flujo H.264 continuo que solo manda
  fotogramas cuando la pantalla cambia (unos 500 KB en 4 s moviéndose). Sale a mitad de píxeles, y en un Android
  antiguo, que lo corta a los 3 minutos, se vuelve a lanzar.
- **La pantalla** ([AndroidPanel.swift](../../apps/mac/App/Piopio/AndroidPanel.swift)): `H264Stream` corta el flujo
  Annex B en unidades (SPS y PPS dan el formato; cada slice es una muestra con prefijo de longitud). `FrameDecoder` lo
  descodifica con VideoToolbox en IOSurfaces que una capa muestra, como la pantalla del simulador. Con
  `AVSampleBufferDisplayLayer` no se veía nada en las fotos de la ventana.
  - **El último fotograma:** una unidad solo acaba donde empieza la siguiente, y screenrecord no manda más mientras la
    pantalla no cambia. Si en 50 ms no llega nada, la unidad pendiente se da por completa y se muestra.
- **Tus manos:** clic y arrastre con `input motionevent` DOWN, MOVE y UP, así que arrastrar va en vivo (de cada tanda de
  movimientos solo espera el último). Las teclas: Retorno, borrar, tabulador, espacio y flechas como `keyevent`, Esc como
  Atrás, y el ASCII como `input text`. Tocar o escribir para el turno del agente, como en el simulador.
- **La cabecera** de un Android: Atrás, Inicio, Foto al mensaje (`screencap -p`) y Más (claro u oscuro con `cmd uimode
  night`, y apagar con `adb emu kill`).
- **Un tipo de dispositivo común** (`PanelDevice`): el menú agrupa iPhone, iPad, Apple TV y Android, con el mismo id que
  el motor (`android:<AVD>`), para que seguir al agente y las reservas valgan igual. Los dispositivos Android llegan un
  momento después que los de Xcode, cuando contesta adb. Los proyectos de Android también tienen la vista Simulador.
- **Un tropiezo de Swift:** `adb emu` acaba las líneas en `\r\n`, que en Swift es un solo carácter, así que partir por
  `"\n"` no las partía y el emulador encendido salía apagado. Se parte por saltos de línea de cualquier tipo.
- **Probado en real:** con el emulador encendido y la app de ejemplo abierta, el panel la mostró en vivo; tres toques
  por adb con la app abierta pasaron a "3 birds" en el panel. Se compiló en una copia limpia del último commit más estos
  archivos, porque el árbol de trabajo tenía a medias un archivo de otra sesión (`CommentLayer.swift`, spec 71) que no
  compilaba.
- **Sin probar:** tocar y escribir con tu ratón y tu teclado en el panel (los mismos comandos de adb sí se probaron).

### 4.8 La segunda ronda del panel, hecha el 2026-12-31

De los bocetos [Round2.html](../design/simulator-panel/Round2.html): eligió 1A, 2A y 3.

- **1A, la pantalla arriba.** La pantalla va con su propia forma (`aspectRatio`) bajo la cabecera, nunca a más de la
  mitad de sus píxeles. El mando del Apple TV va justo debajo, y lo que sobra queda para el log. La cabecera muestra el
  nombre sin lo que lleva entre paréntesis ("Apple TV 4K"); el menú lo mantiene.
- **2A, el log de la app** ([SimulatorLog.swift](../../apps/mac/App/Piopio/SimulatorLog.swift)), en un cajón bajo la
  pantalla.
  - **De dónde sale:** en los simuladores de Xcode, de los archivos donde `simulator_run` manda el stdout y el stderr de
    la app, leídos cada medio segundo. En Android, de `adb logcat --pid` del proceso de la app, que vuelve a empezar si
    la app cambia de proceso.
  - **Qué app:** la última que lanzó `simulator_run` en la conversación.
  - **Cerrado,** es una línea con el último mensaje y cuántos llegaron. **Abierto,** tiene App, Errors y Everything,
    Copiar y Limpiar.
  - **Si la app se cuelga** (un "Fatal error", una excepción sin capturar o un FATAL EXCEPTION), el cajón se abre solo
    en Errors y el título dice "<App> quit". Send pone esas líneas en tu mensaje.
- **3A, en la pantalla:** un aro donde tocó el agente, durante unos segundos tras cada toque o deslizamiento, y un rótulo
  con el paso mientras conduce. Los puntos llegan en píxeles de la foto que vio el agente (el lado largo a 1400 como
  mucho), y se pasan a fracciones con el tamaño del dispositivo.
- **3B, en la conversación:**
  - `ToolWords` dice "Tapped 322, 350", "Swiped …", "Typed “…”" y "Pressed home", y la línea plegada dice "built the
    app" y "used the simulator · iPhone 18 Pro (6 steps)".
  - Cada paso del simulador tiene en su fila la foto que devolvió, con el aro donde tocó (`CardImage.markX`/`markY`). Una
    foto alta se muestra entera, estrecha. Al hacer clic se abre en grande.
- **Probado en real** con un turno del modelo de pruebas que usa el simulador (`call: simulator_* | {…}`):
  - el panel se abrió solo, con la barra y el rótulo;
  - el cajón contó "4 new · birds: 3";
  - los pasos salieron con sus palabras, sus fotos con el aro y su duración;
  - un "Fatal error" escrito en el stderr de la app abrió el cajón en Errors con "Birds quit".

  Hay tests de Swift para las palabras, la línea plegada y el aro.
- **Lo que se vio de PN6:** una conversación de una prueba anterior seguía teniendo el iPhone, así que la siguiente
  recibió el rechazo, como debe. El archivo de reservas es de todo el Mac, también entre carpetas de Piopio distintas.
- **Lo que quedó sin hacer** se hizo después, en §4.9.

### 4.9 Lo que faltaba del panel, hecho el 2026-12-31

- **Nombrar lo que toca.** Antes de tocar, el motor lee qué hay en ese punto, y el paso dice "Tapped “Add a bird” at
  322, 350". Si no hay nada que leer, dice solo el punto.
  - **En los simuladores de Xcode** no hay árbol de accesibilidad sin XCTest. `piopio-sim describe <x> <y>` lee el
    texto de la pantalla con Vision (`VNRecognizeTextRequest`, rápido y sin corrección de idioma). Devuelve la línea
    que contiene el punto, o la más cercana a menos de un 8 % de la pantalla.
  - **Un piopio-sim antiguo** contesta "unknown command" a `describe`, y el paso dice solo el punto.
  - **En Android** se usa el árbol de la pantalla: `uiautomator dump`, con `elementAt` en `android.ts`.
    - Da el texto o la descripción del elemento más pequeño que contiene el punto.
    - Si se pulsa una fila o un botón cuyo texto está en sus hijos, da las palabras de dentro (hasta tres).
  - **En la conversación,** `ToolWords` muestra las palabras entre comillas ("Tapped “Add a bird”").
- **Agrupar pasos repetidos.** `ToolWords.groupRepeats` junta toques, deslizamientos, teclas y textos seguidos que son
  iguales (mismos argumentos) y salieron bien. La fila dice "· 3 times", con la foto del último y el tiempo de todos.
- **La altura del cajón del log se arrastra** desde su borde de arriba, entre 80 y 520 pt, y se guarda
  (`simulatorLogHeight`). La pantalla de arriba se encoge.
- **Girar el dispositivo.**
  - **Cómo gira en Xcode 27.** Ya no hay Simulator.app, y DeviceHub gira con XCTest (`setDeviceOrientation:` de
    XCUIAutomation, a través de testmanagerd), que es demasiado pesado para esto.
  - **Cómo gira Piopio.** Envía el evento de siempre de Simulator: un GSEvent "device orientation changed" (50, con la
    marca de host 0x20000) al puerto `PurpleWorkspacePort` del dispositivo (`SimDevice lookup:error:`). El formato es el
    de idb: mensaje de 108 bytes, `msgh_id` 0x7B, tamaño 4 en 0x48 y el valor en 0x4C.
    - Los números son los de UIDeviceOrientation: 1 vertical, 2 boca abajo, 3 apaisado a la izquierda (girado en sentido
      contrario a las agujas, con su parte de arriba a la izquierda) y 4 apaisado a la derecha.
    - Probado en iOS 27.3: Safari gira, `simctl io screenshot` sale apaisada (2622 × 1206), y un toque en "Yahoo" en
      apaisado abre Yahoo.
  - **Toques y lectura en apaisado.** El framebuffer y la pantalla táctil siguen en vertical. `PSScreen` guarda la
    orientación por dispositivo en `~/Library/Caches/Piopio/simulator-orientation/<udid>`, junto a la hora de arranque
    (`lastBootedAt`): un dispositivo que ha arrancado después vuelve a estar en vertical.
    - Los puntos de `touch` son fracciones de lo que se ve y se pasan a la pantalla en vertical: con 3, (u, v) va a
      (1 − v, u).
    - Vision lee la imagen con su orientación (`.left`, `.right` o `.down`), así que sus cajas ya están en lo que se ve.
  - **En Android:** `settings put system user_rotation` con el giro automático apagado. `input` toma los puntos en la
    pantalla girada, así que solo se cambian los lados del tamaño (`shown`).
  - **Herramienta.** `simulator_rotate` acepta portrait, landscape (= landscape_left), landscape_right y upside_down.
    Va entre las herramientas que tocan (`INPUT_TOOLS`, `SIMULATOR_ACT_TOOLS`), y en un Apple TV dice que no gira.
  - **Panel.** El botón Rotate Left de la cabecera da un cuarto de vuelta cada vez.
    - **Apple:** la capa de la pantalla gira con su forma (`CATransform3DMakeRotation`), y la foto que añade a tu mensaje
      sale girada.
    - **Android:** screenrecord mantiene la forma con la que empezó, así que se reinicia girado.
    - **Qué orientación hay:** en Apple el panel la lee cada segundo; en Android, la de la pantalla cada pocos segundos
      y en cuanto acaba un `simulator_rotate` (§4.16).
- **Probado en un emulador Android real** (Piopio_Pixel, con `PIOPIO_REAL_ANDROID`):
  - cada toque dijo lo que tocó ("Tapped “ADD A BIRD”", en mayúsculas como lo pinta el botón);
  - `simulator_rotate` dejó la foto apaisada (1400 × 630) y un toque en ella dio en el botón (la actividad se rehace al
    girar, y cuenta "1 birds");
  - al volver a vertical, la foto volvió a 630 × 1400.

  El panel, con un turno del modelo de pruebas en la app: tras `simulator_rotate` mostró la pantalla del emulador en
  vivo y derecha en apaisado (screenrecord empezado de nuevo, girado), con "Tapped “ADD A BIRD” · 2 times" en la
  conversación y "birds: 2" en el log; al volver a vertical se rehízo igual y el toque dio en el botón.

### 4.10 El simulador en Solo lectura, y los proyectos que no se reconocían (2026-12-31)

Lo vio la prueba del panel con Android: la conversación empezó en Solo lectura y todos los pasos fallaron.

- **Proyectos que no se reconocían.** `detectLens` (`projects.ts`) busca unos archivos para saber si una carpeta es
  código. No tenía `build.gradle.kts` ni `settings.gradle(.kts)`, el formato por defecto de Android Studio, que además
  no crea un repositorio git. Un proyecto Android nuevo se abría como carpeta de documentos, en Solo lectura. Ahora
  cuentan también esos archivos, `project.yml`, `pubspec.yaml` y cualquier carpeta `.xcodeproj` o `.xcworkspace`
  (`test/project-lens.test.ts`).
- **En Solo lectura no había simulador.** `simulatorFor` (`sessions.ts`) dejaba fuera el perfil de chat, que es el de
  Solo lectura, desde PAR9. No se cargaban las herramientas ni aparecía el panel, aunque la guía decía que en Solo
  lectura los toques preguntan, y la spec 05 que listar, mirar y leer el log están permitidos. Ahora el simulador
  está en todos los modos.
  - En Solo lectura, listar, mirar y leer el log no preguntan (`READ_ONLY_TOOLS` en `policy.ts`).
  - Preguntan compilar, arrancar, lanzar, abrir un enlace, tocar y girar.
  - Hay tests de la política, y uno del motor con un proyecto iOS en Solo lectura y en Auto-edit
    (`test/deferred-tools.test.ts`).

### 4.11 Un proyecto Android creado en la conversación, y los errores al arrancar (2026-12-31)

Lo vio el usuario al crear un proyecto Android en una carpeta vacía ("test sim"): no salía el simulador, después salía
el de iPhone, y con el disco lleno el botón Start no decía nada.

- **El simulador llega en el siguiente mensaje.** El motor y la app miraban una sola vez, al abrir la conversación, si
  la carpeta construía una app.
  - **Motor:** `openRuntime` recuerda si el runtime se abrió con el simulador. Antes de cada mensaje,
    `simulatorArrived` (`sessions.ts`) lo cierra y lo abre de nuevo con él, si la carpeta construye una app ahora y la
    conversación está parada (`test/deferred-tools.test.ts`).
  - **App:** `watchSimulator` (`BuildViews.swift`) vuelve a mirar la carpeta cada 3 s mientras no construye nada, y
    entonces aparece el botón de la vista.
- **Un proyecto solo Android enseña el emulador.** El motor ya elegía Android para `simulator_boot` sin plataforma
  (`defaultPlatform`). El panel enseñaba un iPhone, y Start arrancaba ese. Ahora `appPlatforms`
  (`SimulatorPanel.swift`) lee para qué construye la carpeta, y `device(for:prefer:)` enseña primero un dispositivo de
  esa plataforma cuando no hay iOS.
- **Por qué no arranca, dicho al momento.** El emulador escribe su salida en un archivo. Si se cierra antes de salir en
  `adb`, el motor (`emulatorFailure` en `android.ts`) y el panel (`AndroidTools.failure`) dan sus líneas FATAL o ERROR, y
  si es por falta de disco dicen que se libere espacio. Antes, el motor esperaba 240 s para decir "didn't finish
  starting", y el panel no decía nada. En iOS, el panel da el error de `simctl bootstatus`, que el motor ya daba.
  - El botón pasa a **Try again** y el motivo sale debajo (`test/android.test.ts`, también con un emulador falso que
    se cierra).

### 4.12 El marco del móvil y la barra bajo él (2026-12-31)

El usuario quería el marco de un móvil real, como el panel de Claude, y la barra de herramientas en otro sitio: estaba
en la cabecera, junto al nombre del dispositivo. De dos bocetos eligió la barra debajo del móvil (A) frente a al lado (B).

- **El marco** (`DeviceFrame.swift`): iPhone con la isla dinámica y sus botones a los lados, Pixel con el agujero de la
  cámara y los botones a la derecha, y un marco de tableta para iPad y para un Android de pantalla ancha; ninguno para
  una TV.
  - Se dibuja alrededor de la pantalla sin cambiar su tamaño: el bisel detrás, saliéndose, la pantalla recortada con
    sus esquinas redondas, y la isla o el agujero encima, sin recoger clics. Así los toques, las chinchetas de los
    comentarios (71 C5) y las marcas del agente siguen midiendo sobre la pantalla. El panel deja `DeviceFrame.margin`
    alrededor, y `CommentCanvas` deja que la pantalla dibuje ese margen fuera de su recorte (`overflow`).
  - Va justo tras `aspectRatio`, antes de `frame(maxWidth:)`, que ensancha la vista al ancho del panel; las marcas del
    agente también, que antes se medían sobre ese ancho.
  - Probado en la app con el modelo de pruebas: el Pixel derecho y girado (los botones arriba y el agujero a la
    izquierda), y un iPhone 18 Pro con su isla alineada con la barra de estado.
  - Gira con el dispositivo (`turn`, en cuartos de vuelta a la izquierda). El modificador se aplica siempre, también sin
    marco, para que la pantalla no se cree de nuevo cuando se sabe el tamaño de un Android.
  - Las medidas son fracciones del lado corto de la pantalla, aproximadas a un iPhone 17 y un Pixel 9.
- **La barra** (`toolbar`): Atrás en Android, Inicio, Girar, los comentarios y la foto al mensaje, en una píldora bajo
  el móvil. La cabecera se queda con el dispositivo, Más y Cerrar. Un Apple TV conserva su mando, e Inicio y la foto
  van en la píldora.

### 4.13 El menú de dispositivos, por la plataforma del proyecto (2027-01-01)

En un proyecto Android el menú del dispositivo empezaba por los iPhone: listaba todos los simuladores del Mac, primero
los de Xcode. 4.11 solo había cambiado el dispositivo de partida. De dos bocetos el usuario eligió el que no quita
nada (B) frente a mostrar solo los de la plataforma (A).

- Arriba van los dispositivos de las plataformas del proyecto (`appPlatforms`; un iPad cuenta como iOS), por tipo como
  antes, y el resto en el submenú **Other simulators**. Un proyecto con iOS y Android tiene los dos arriba.
- Si no se sabe para qué es el proyecto, o el Mac no tiene ninguno de sus dispositivos, el menú es una sola lista, como
  antes (`SimulatorPanel.split`).
- Elegir uno del submenú funciona igual: se queda para esa conversación.

### 4.14 La prueba con un agente real, y Java sin proxy (2027-01-01)

Con Sonnet 5.5 por OpenRouter, en una copia de "test sim" (un proyecto Android con solo un texto), se pidió: "añade un
botón que cuente los toques, compílalo, lánzalo en el emulador, tócalo tres veces y dime qué se ve".

- **Primer intento: `simulator_build` falló** con `UnknownHostException: services.gradle.org`. El wrapper de Gradle
  baja su versión la primera vez, y el filtro de red deja pasar ese sitio, pero Java no lee `HTTPS_PROXY`: buscaba el
  nombre por su cuenta, y en el sandbox no hay DNS. El agente lo achacó a que el sandbox no tiene red y propuso
  compilar fuera de él.
- **El arreglo** (`proxyEnv`, en `packages/extensions/src/sandbox.ts`): cada comando filtrado lleva también
  `JAVA_TOOL_OPTIONS` con `http(s).proxyHost`, `http(s).proxyPort` y `http.nonProxyHosts=localhost|127.0.0.1`, detrás de
  las opciones que ya tuviera el usuario. Sirve a toda JVM: el wrapper, el demonio de Gradle y Maven.
- **Segundo intento, con el arreglo:** el wrapper bajó Gradle 8.9 por el proxy y la primera compilación tardó 84 s,
  con las dependencias de Google Maven. Después: `simulator_run`, y tres `simulator_tap` que dijeron "Tapped “TAPPED 0
  TIMES”", 1 y 2. El panel mostró "TAPPED 3 TIMES", y el agente contestó bien.
- **Tu ratón y tu teclado en el panel:** tres clics llevaron el contador a 6, y el primero puso "You're using it ·
  Hand back". El botón Atrás de la barra volvió a la pantalla anterior. Con el panel delante, Esc hizo de Atrás, y en el
  buscador de Google se escribió "hola piopio" con la barra espaciadora.
  - Un espacio enviado como carácter sin su tecla (lo que manda una herramienta, no un teclado) se pierde: `keyDown`
    reconoce el espacio por la tecla 49.
- **El menú de dispositivos** (§4.13): arriba "Android" con el Pixel marcado, y en Other simulators los iPhone y los
  Apple TV.

### 4.15 La misma prueba en iPhone (2027-01-01)

Con la app de ejemplo de los tests (`test/fixtures/simulator-birds`, copiada) y Sonnet 5.5: "compílala, lánzala en un
iPhone, toca Add a bird tres veces, escribe Piopio en Name y pulsa Return".

- **El agente** lo hizo sin pedir ninguna aprobación: `simulator_build` (6 s), un `simulator_run` que falló porque el
  iPhone estaba apagado ("Start it with simulator_boot first"), `simulator_boot`, otra vez `simulator_run`, tres toques
  ("Tapped “Add a bird”"), un toque en "Name", `simulator_type` y `simulator_press return`. Contestó "3 birds" y
  "Piopio", como mostraba el panel, con el marco del iPhone y la isla en su sitio.
- **Tu ratón:** tres clics llevaron el contador a 6; el primero puso "You're using it". Inicio, en la barra, volvió a
  la pantalla de inicio del iPhone.
- **Sin probar: tu teclado en el panel del iPhone.** La prueba corría en una segunda copia de Piopio y la ventana de
  delante era la de verdad, con un borrador: escribir con la pantalla tomada habría ido a ese borrador.
- La copia de prueba volvió sola a Inicio dos veces. Probablemente porque comparte las preferencias con la Piopio de
  verdad (el mismo identificador), que se estaba usando a la vez; no se ha visto con una sola copia abierta.

### 4.16 El marco de Android, girado como su pantalla (2027-01-01)

Lo vio la prueba de las chinchetas en Android (71 §16): tras Start, el marco del Pixel salía apaisado con la pantalla
derecha, y solo tres Rotate lo volvían a poner bien.

- **Por qué:** el panel leía el giro de los ajustes (`user_rotation`, si `accelerometer_rotation` era 0), una vez por
  dispositivo y tras cada `simulator_rotate`. Un `user_rotation` 1 de una prueba anterior daba apaisado justo al
  arrancar, y el panel no volvía a mirar. Los ajustes tampoco dicen lo que se ve: la pantalla de inicio del Pixel no gira
  aunque `user_rotation` sea 1.
- **Ahora** lee el giro de la pantalla, `mCurrentRotation` de `dumpsys window displays` (`AndroidTurn.parse`, en
  PiopioKit). Lo lee al elegir un dispositivo y en cuanto acaba un `simulator_rotate`, y además cada 3 s, de uno en uno
  (`AndroidTurn.Pace`): así sigue un arranque y los giros que no hace el panel. Cada lectura es un `adb shell` de unos
  200 ms.
- **Rotate Left** sigue girando el marco al instante. El panel no lee en los 3 s siguientes, y descarta una lectura
  empezada antes del giro, para no deshacerlo mientras el emulador gira. Si la app no gira (la pantalla de inicio), la
  siguiente lectura deja el marco derecho, como la pantalla.
- **Probado** en una copia de Piopio con Piopio_Pixel:
  - con `user_rotation` 1 y el giro automático apagado en la pantalla de inicio, el marco salió derecho, como la
    pantalla;
  - en Ajustes, un `user_rotation` 1 hecho con adb mientras el panel se veía lo puso apaisado en unos segundos.
- **Sin probar en la app:** el botón Rotate Left y `simulator_rotate` con el cambio. Su orden de lecturas lo cubren los
  tests (`AndroidTurnTests`).

### 4.17 `simulator_run` enciende el dispositivo apagado (2027-01-01)

En la prueba de §4.15 el primer `simulator_run` falló ("iPhone 18 Pro isn't running. Start it with simulator_boot
first"), y el agente tuvo que encenderlo y repetir: un paso fallido en la conversación sin motivo.

- `simulator_run` enciende el dispositivo elegido si está apagado, igual que `simulator_boot` (`start`: `bootstatus -b`
  y la ventana de Simulator, o el emulador), y después instala y lanza. El paso dice "Started iPhone 18 Pro. … is
  running on iPhone 18 Pro."
- Lo que enciende queda reservado como encendido por Piopio, así que se apaga cuando la conversación lo suelta (PN7).
- Si no arranca, el paso dice por qué, como `simulator_boot`.
- La foto, un enlace (`simulator_open_url`) y los toques siguen pidiendo un dispositivo encendido: mirar o tocar no
  debería encender nada por su cuenta.
- El prompt del proyecto lo dice ("simulator_run starts the simulator if it's off").
- Tests: `simulator.test.ts` (iPhone), `simulator-holds.test.ts` (queda como encendido por Piopio) y `android.test.ts`
  (el emulador). Sin probar en la app con un agente real.

## 5. Preguntas abiertas

- **¿watchOS y visionOS?** Propuesta: fuera hasta que alguien lo pida. El reloj no tiene mando ni toques útiles por
  `simctl`, y visionOS necesita otra forma de entrada.
- ~~**¿Frameworks privados de CoreSimulator?**~~ Sí, decidido el 2026-12-31 tras S1, sin dar por hecha ninguna versión
  de Xcode ni de macOS (§4.2). El riesgo de que un Xcode los rompa lo cubren la comprobación al arrancar y la prueba
  real.
- **¿Dispositivos físicos?** Un iPhone por cable (`devicectl`) o un Android por `adb`. Propuesta: más adelante, con su
  propia spec, porque instalar en un dispositivo real necesita firma.
- **¿El panel en su propia ventana?** El Navegador se puede sacar del panel (22 §5). Propuesta: lo mismo, en S4 si sale
  barato.
- **¿Verlo desde el teléfono (57)?** El panel transmite fotogramas; la app de teléfono podría mostrarlos. Propuesta:
  después de S6.
