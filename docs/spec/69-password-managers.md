# 69 · Iniciar sesión con tu gestor de contraseñas

**Propuesta, pendiente de decisión. No hay nada construido.** Escrita el 2026-12-30. El mismo día el usuario decidió empezar por
**Bitwarden**, que es el gestor que usa. Retoma lo que la spec 22 dejó para
más adelante (BW4 y §10: *"Filling a saved sign-in from the Keychain on your approval, without the model seeing it"*).

**En una línea:** cuando una página pide iniciar sesión, el modelo pide a Piopio que lo haga. Piopio busca la
contraseña en tu gestor de contraseñas (Bitwarden primero), comprueba que la página es de ese sitio, te pide permiso y rellena los campos
él mismo. El modelo nunca ve la contraseña.

## 1. Lo que hay hoy

- **Iniciar sesión te toca a ti.** BW4 (22 §2): el modelo nunca escribe ni lee contraseñas ni números de tarjeta.
  Escribir en un campo de contraseña, de código o de tarjeta se rechaza, también cuando el foco llega por un clic o
  por Tab (22 §15). El mapa de la página deja esos campos fuera y dice cuántos hay ("the user fills these").
  `BrowserScript.swift` lo hace en el Mac y `cdp-browser.ts` en el servidor y en Cloudflare.
- **El modelo te pasa la tarea y espera.** Te dice que inicies sesión en el panel y espera a que le avises. Con un
  agente lo haces desde Watch (22 §16). Con un agente en la nube o en tu servidor, desde Live View (33 §19), donde
  ⌘V pega lo que tengas en el portapapeles, por ejemplo una contraseña copiada del gestor.
- **La sesión se queda en el perfil.** Cada perfil (el tuyo, el de cada agente) guarda las cookies entre lanzamientos
  (22 §7). Piopio no guarda ninguna contraseña web.
- **Los secretos de Piopio están en el Keychain.** Los tokens de API y de canales se nombran como `secret:NOMBRE`
  (06 AD2). El motor los lee con `secrets.get` desde la app, o con `piopio-secrets` cuando la app está cerrada.

**Dónde falla:** cuando caduca una sesión, una automatización que corre sola se queda parada hasta que vuelves. Un
agente nuevo empieza sin sesiones, así que hay que iniciarlas una a una desde Watch. Y copiar contraseñas al
portapapeles para pegarlas en Live View no es seguro.

## 2. Lo que hay fuera (comprobado el 2026-12-30, sin probar)

| Qué | Cómo | Para Piopio |
|---|---|---|
| **1Password CLI** (`op`) | Con la integración de la app de escritorio, `op` se desbloquea con Touch ID. Con `op item list` se buscan los logins y con `op item get … --reveal` (y `--otp`) se leen sus campos. En un servidor usa una *service account* (`OP_SERVICE_ACCOUNT_TOKEN`) limitada a las bóvedas que tú elijas. | La mejor opción: no pide la contraseña maestra, y en un servidor la cuenta solo ve una bóveda. |
| **Bitwarden CLI** (`bw`) | `bw unlock` solo acepta la contraseña maestra y devuelve una clave de sesión. Esa clave vale hasta `bw lock` o `bw logout`, pero solo llega a otro proceso si se le pasa en `BW_SESSION`. Con `bw list items --url` se buscan los logins de un sitio y con `bw get totp` se lee el código. `bw serve` deja el almacén abierto en una API REST local. El CLI oficial no tiene Touch ID. Hay envoltorios no oficiales que piden el desbloqueo a la app de escritorio por su IPC (bwbio, bwx). | Funciona. Piopio tiene que pedirte la contraseña maestra (PW10), o depender de código no oficial. |
| **Passwords de macOS / iCloud Keychain** | No hay una API pública para leer la contraseña de cualquier sitio desde una app que no es Safari. `ASAuthorizationWebBrowserPublicKeyCredentialManager` (macOS 13.3+) da acceso a passkeys, no a contraseñas, y exige un permiso que Apple concede a navegadores. | Fuera, de momento. Las passkeys siguen siendo cosa tuya (PW7). |
| **1Password Agentic Autofill** | La extensión de 1Password rellena los datos en el navegador de un agente con tu aprobación (Browserbase en 2025, Claude en 2026). | Necesita la extensión en Chromium. El browser de Piopio en el Mac es WebKit y no carga extensiones. Se descarta por ahora (§5). |
| **Servidores MCP de gestores** (Bitwarden, otros) | Le devuelven la contraseña al modelo como texto. | Justo lo que esta spec evita. Piopio no los usa para esto. |

## 3. Decisiones propuestas

- **PW1 · El modelo pide, Piopio rellena.** Una herramienta nueva, `browser_sign_in`, con `account` como parámetro
  opcional, actúa sobre la pestaña actual. Rellena el usuario y la contraseña que haya en la página, uno o los dos,
  y no envía el formulario: el modelo pulsa luego "Iniciar sesión" o "Siguiente" como cualquier otro botón. Así los
  inicios de sesión en dos pasos (primero el correo, luego la contraseña) son dos llamadas. El modelo recibe
  "Rellenados el usuario y la contraseña de github.com (cuenta toño)" o el motivo por el que no se pudo. Nunca recibe
  el valor.
- **PW2 · El gestor lo eliges tú y hay uno solo.** En Settings › Browser, **Contraseñas**: Ninguno (por defecto),
  Bitwarden o 1Password. Primero Bitwarden, porque es el que usa el usuario (decidido el 2026-12-30). 1Password
  viene después (PW12). Las dos fuentes son la misma interfaz en el motor: buscar los logins de un dominio, leer uno y
  leer su código.
- **PW3 · El sitio lo decide Piopio, no el modelo.** Solo se rellena si el dominio registrable de la página coincide
  con una de las direcciones guardadas en el login. Esto vale para la página de arriba y para el marco donde está el
  campo. Se usa la misma lista de sufijos que para los sitios permitidos (22 §15). Solo con https. Si no hay login
  para ese dominio, no se rellena nada, diga lo que diga el modelo o la página. Esto protege contra el phishing y
  contra una página que intente engañar al modelo.
- **PW4 · El modelo puede ver qué cuentas hay, no sus contraseñas.** Si hay varios logins para el sitio y el modelo no
  dice cuál, la respuesta los enumera por título y usuario ("toño", "trabajo") para que elija. Los usuarios se pueden
  enseñar; las contraseñas y los códigos, nunca.
- **PW5 · Pide permiso la primera vez en cada sitio, en cualquier modo.** Una tarjeta en la conversación: "Iniciar
  sesión en github.com como toño con 1Password", con Permitir · Denegar · Permitir siempre en github.com. En Build es
  el aviso de aprobación de Build. Ni Auto-edit ni Full auto se lo saltan. "Siempre" queda en Settings › Browser
  junto a los sitios permitidos. Además, el propio gestor puede pedir Touch ID. Piopio no evita ese aviso ni lo
  imita.
- **PW6 · Los agentes, solo en los sitios que tú les das.** El Browser del Setup del agente (22 §16) gana una lista:
  **Puede iniciar sesión en**. Un sitio que no está en la lista se convierte en una aprobación del agente, que va a su
  chat, a Needs you y a una notificación. Una automatización configurada para saltarse lo que necesita tu permiso se
  salta ese paso. Sirve tanto con el perfil propio del agente como con el tuyo.
- **PW7 · Códigos sí, tarjetas y passkeys no.** Los códigos de un solo uso guardados en el gestor (TOTP) se rellenan
  en un campo `one-time-code` con las mismas reglas que la contraseña. Los códigos por SMS o correo, las passkeys, los
  CAPTCHA y los pagos siguen siendo cosa tuya, como hoy. Los números de tarjeta nunca se rellenan: BW4 sigue valiendo
  para los pagos.
- **PW8 · La contraseña no se queda en ningún sitio.** Vive en memoria solo mientras se rellena el campo. No se guarda
  en el transcript, en `tool-details.ts`, en los logs del motor, en `protocol.samples.json` ni en una caché. Después:
  - el campo sigue fuera del mapa y su valor no se puede leer (`value` rechaza los campos secretos);
  - las capturas difuminan los campos secretos. **Esto falta desde W2 (22 §15) y hay que hacerlo antes** (fase C1);
  - por si acaso, todo lo que vuelve al modelo desde esa pestaña (mapa, lectura, consola, red) se revisa durante el
    resto de la sesión: si aparece la contraseña exacta, se cambia por "••••".
- **PW9 · Un solo camino: el motor busca, el browser rellena.** El motor lanza `bw` (o `op`), encuentra el login y
  manda los valores en la llamada `app.tool` que rellena el campo, dentro de un campo `fill` que el protocolo marca
  como secreto y que nunca se guarda. En el Mac rellena la app (`setValue` en el mundo aislado, y teclas si la página
  no lo acepta, como hace `browser_type`). En el servidor y en Cloudflare rellena `CdpBrowser`. Así funciona igual en
  todos los sitios donde hay un browser.
- **PW10 · Bitwarden se desbloquea con tu contraseña maestra, en un campo nativo.**
  - La app la pide en un `SecureField` propio, nunca en una página ni en el composer. Aparece en Settings › Browser
    › Contraseñas, o en una tarjeta cuando el modelo llama a `browser_sign_in` con Bitwarden bloqueado.
  - La app ejecuta `bw unlock --passwordenv` y le da al motor la clave de sesión. La contraseña maestra no llega nunca
    al motor ni al modelo, y no se guarda.
  - La clave de sesión vive en la memoria del motor, nunca en el Keychain ni en disco. El motor lanza `bw` en cada
    búsqueda con `BW_SESSION` en su entorno, y en el de nadie más.
  - Se bloquea con `bw lock` al pasar el tiempo elegido sin uso (15 minutos por defecto, 1 hora, 4 horas o hasta cerrar
    la app), al bloquear el Mac y al cerrar la app. Bitwarden ofrece las mismas opciones para su propio bloqueo.
  - Si un agente o una automatización lo necesita mientras está bloqueado, el paso va a Needs you ("Desbloquea
    Bitwarden para iniciar sesión en github.com") y la automatización espera o se lo salta, según su configuración.
  - **No se usa `bw serve`:** su API local respondería a cualquier proceso del Mac con el almacén abierto (el mismo
    problema que tuvo el servidor HTTP de Playwright, 22 §13).
  - Se respeta la detección de direcciones de cada login de Bitwarden. Un login marcado como "Never" no se rellena
    nunca. PW3 se aplica siempre además, aunque el login diga otra cosa.
  - Si Bitwarden añade al CLI oficial el desbloqueo con la app de escritorio (Touch ID), se pasa a eso y deja de hacer
    falta la contraseña maestra.
- **PW11 · En tu servidor, una cuenta de Bitwarden solo para Piopio.** Allí no hay nadie que escriba la contraseña
  maestra. Creas una segunda cuenta de Bitwarden y le compartes, en una organización, solo una colección con los
  logins que quieres darle. Su contraseña maestra se guarda como `secret:NOMBRE` y el servidor la usa para desbloquear.
  Si alguien se hace con el servidor, solo ve esa colección. Lo único que limita su uso es la lista de sitios de PW5 y
  PW6. Por comprobar en C0: que la organización gratuita de Bitwarden permite dos usuarios y una colección compartida,
  y que el CLI inicia sesión con la clave de API (`bw login --apikey`), sin el código de dos pasos. En Cloudflare,
  más adelante: allí no hay CLI.
- **PW12 · 1Password, después.** `op` con la integración de la app de escritorio (Touch ID, sin contraseña maestra). En
  el servidor, una service account (`OP_SERVICE_ACCOUNT_TOKEN` como `secret:NOMBRE`) que solo ve la bóveda que crees
  para Piopio. Mismas reglas que Bitwarden.
- **PW13 · Computer use no cambia.** Los gestores de contraseñas siguen en la lista de lo que nunca se toca (23 §4.2) y
  los campos seguros siguen cerrados. Esta spec es solo para el browser.

## 4. Fases

| Fase | Qué | Hecho cuando |
|---|---|---|
| **C0** | Prueba con el Bitwarden del usuario: instalar `bw` (no está en este Mac) e iniciar sesión; `bw unlock --passwordenv` lanzado desde la app y la clave usada por el motor; cuánto tarda `bw list items --url` (el CLI es Node y arranca lento); qué devuelve con varias cuentas y con la detección de direcciones; `bw get totp`. Lo que pide PW11 en el servidor. `setValue` en los inicios de sesión de GitHub, Google (dos pasos) y uno hecho con React | Una nota en `docs/research/` con lo medido |
| **C1** | Lo que hace falta antes: capturas con los campos secretos difuminados (Mac y `CdpBrowser`); el filtro de PW8; `fill` secreto en el protocolo | Tests: una página que repite la contraseña en el texto llega al modelo con "••••"; una captura no la muestra |
| **C2** | Bocetos de la tarjeta de PW5, del desbloqueo de PW10 y de Settings › Browser › Contraseñas | El usuario los aprueba |
| **C3** | PW1–PW5 y PW7–PW10 con Bitwarden, en conversaciones y Build en el Mac | Con un modelo real, "entra en mi cuenta de GitHub y dime mis notificaciones" pide desbloquear y permiso, rellena, y ni el transcript ni los logs tienen la contraseña |
| **C4** | PW6 para agentes | Una automatización con github.com en la lista inicia sesión sola; con un sitio que no está, va a Needs you |
| **C5** | PW11 en el servidor | Un agente en el servidor inicia sesión con la cuenta de Piopio y no ve los logins que no están en su colección |
| **C6** | PW12, 1Password | Igual que C3, con 1Password |
| **C7** | Un artículo de la guía (`docs/guide/`) sobre el browser y los inicios de sesión. Hoy no hay ninguno | `corepack pnpm web` pasa |

## 5. Lo que no se propone

- **Un almacén de contraseñas propio de Piopio.** Piopio podría ofrecer guardar la contraseña cuando inicias sesión en
  el panel, como hace un navegador. Sería útil sin gestor y en la nube, pero significa un almacén más que cuidar y deja
  de valer lo que dice 22 §7. Queda como pregunta abierta.
- **La extensión de 1Password.** Funcionaría con un Chromium (el del servidor, o uno en el Mac). Se puede retomar si
  algún día el browser del Mac vuelve a Chromium (22 BW1).
- **Que el modelo use el CLI del gestor.** `op` y `bw` no se ofrecen en el `bash` de Build para esto. Si el usuario
  los usa ahí, es su terminal. Las reglas de Build no cambian.

## 6. Preguntas abiertas

1. **¿Cuánto tiempo abierto por defecto?** PW10 propone 15 minutos sin uso. Con eso, una automatización de
   madrugada casi siempre encontrará Bitwarden bloqueado y esperará a que lo desbloquees. "Hasta cerrar la app" se lo
   ahorra, pero deja la clave en memoria durante horas.
2. **¿Rellenar y enviar en un solo paso?** PW1 propone que solo rellene, para que el modelo vea la página y pulse el
   botón correcto. Rellenar y enviar a la vez ahorra un paso, pero haría falta adivinar cuál es el botón de enviar.
3. **¿"Permitir siempre" vale para todos los agentes o solo para tus conversaciones?** PW5 y PW6 los separan, igual
   que se separan hoy los sitios permitidos.
4. **¿Un almacén propio (§5)?** Solo si C5 demuestra que los agentes del servidor lo necesitan.
