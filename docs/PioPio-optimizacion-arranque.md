# PioPio · Optimización del arranque del engine en macOS

13 de diciembre de 2026 · Análisis preliminar y propuesta técnica

## Recomendación

Empezaría por instrumentar el arranque, activar la caché de compilación de Node y reducir las esperas en Swift. La prueba preliminar apunta a un ahorro de unos 400 ms hasta el intento de abrir el socket. Falta medir cuánto se traduce en tiempo ahorrado hasta poder enviar el primer mensaje.

Conviene medir por separado cuánto tarda el engine en aceptar peticiones y cuánto tarda la aplicación en permitir la primera interacción. La segunda espera continúa después de conectar con el engine.

## 1. Caché de compilación de Node.js

La aplicación empaqueta el engine en un fichero de unos 21 MB. El ejecutable incluido de Node v24.22.0 admite `NODE_COMPILE_CACHE`. Configuraría esta variable antes de lanzar Node, tanto desde la aplicación como desde el lanzador en segundo plano, con un directorio persistente y privado del usuario.

### Resultados de la prueba

Se usaron la compilación local de distribución, un directorio temporal compartido entre ejecuciones y el modelo simulado mediante `PIOPIO_FAUX=1`. Se alternaron ejecuciones con y sin caché.

| Condición | Tiempos individuales (ms) | Mediana (ms) |
|---|---|---:|
| Primera ejecución sin caché | 2.226 | 2.226 |
| Primera ejecución con caché vacía | 1.296 | 1.296 |
| Siguientes sin caché | 893 y 1.396 | 1.144,5 |
| Siguientes con caché caliente | 632, 860 y 738 | 738 |

La reducción observada entre las medianas de las ejecuciones posteriores fue del **35,5 %**. La muestra es pequeña y los tiempos varían bastante. Las dos primeras ejecuciones partieron de estados distintos del directorio de datos, por lo que su diferencia no permite estimar el efecto de la caché en una instalación nueva.

**Límite de la medición.** El entorno denegó la apertura del socket Unix con `EPERM`. Se midió desde el lanzamiento del proceso hasta recibir ese error. Quedaron fuera la conexión, el intercambio inicial con Swift y la carga de la interfaz. Para validar el cambio hay que repetir la prueba con permisos para abrir el socket.

## 2. Reducir las esperas en la aplicación

En `apps/mac/App/Piopio/EngineController.swift`, el método `start()` espera a que termine esta secuencia tras conectar.

```swift
try await refreshCatalog()
try await loadModels()
await loadProviders()
await loadConnectors()
status = .ready
```

A su vez, `refreshCatalog()` consulta por separado conversaciones, sesiones de desarrollo y agentes. Después carga los ajustes si faltan y solicita los proyectos. En total pueden ejecutarse hasta ocho peticiones consecutivas antes de llegar a `.ready`.

| Datos | Cuándo cargarlos |
|---|---|
| Conversación activa, ajustes esenciales y modelo seleccionado | Al conectar |
| Conversaciones, proyectos, agentes y sesiones de desarrollo | En paralelo cuando sean independientes |
| Catálogo completo de modelos | En segundo plano si el modelo seleccionado ya está validado |
| Proveedores y conectores | En segundo plano, con estado de carga propio |

Permitiría escribir en cuanto aparezca el editor y habilitaría el envío cuando estén confirmados la sesión, el modelo y las credenciales necesarias. Si la latencia de las llamadas sigue siendo relevante, evaluaría una operación `app.bootstrap` para recuperar el estado mínimo en una sola petición.

En el engine, `packages/engine/src/server.ts` espera a `hub.ready()` antes de abrir el socket. En `packages/engine/src/models.ts` ya se usa `refreshOnCreate: false`. Mediría el coste de crear el entorno de modelos antes de cambiar esa dependencia.

## 3. Cargar dependencias bajo demanda

Revisaría el peso y el tiempo de evaluación de las dependencias en `packages/engine/scripts/bundle.mjs`. La siguiente distribución es una hipótesis que hay que validar con un perfil de arranque.

| Módulo | Momento propuesto |
|---|---|
| Protocolo, núcleo y acceso a sesiones | Arranque |
| Proveedor elegido | Arranque o precarga |
| Claude Agent SDK | Al utilizar Claude Code |
| Navegador y Computer Use | Primer uso |
| Procesamiento de imágenes | Primera imagen |
| MCP y conectores externos | Al detectar una configuración activa o cuando se necesiten |
| Skills específicas | Al solicitarlas |

Verificar que el empaquetado mantenga separados los módulos diferidos. Medir también la primera ejecución de cada función para detectar si la espera se ha trasladado a una interacción frecuente.

## 4. Detectar antes que el engine está disponible

Swift espera 100 ms entre intentos de conexión. El intervalo puede añadir casi 100 ms si el socket empieza a aceptar conexiones justo después de una comprobación.

Probaría intervalos de 10, 20, 40, 80 y después 100 ms, conservando el plazo total actual. Esto beneficia sobre todo a los arranques muy rápidos. Para eliminar la espera residual en arranques más largos, el proceso podría avisar al lanzador en cuanto esté escuchando.

## 5. Mostrar la última interfaz conocida

Guardar localmente un resumen de las conversaciones, proyectos, agentes, modelo seleccionado y última conversación abierta. Restaurarlo al abrir la ventana y reconciliarlo con los datos del engine al conectar.

El usuario podría escribir mientras se establece la conexión. La actualización debe conservar el borrador, aislar los datos por perfil y evitar enviar a una sesión eliminada o a un modelo que haya dejado de estar disponible.

## Prioridades

| Prioridad | Cambio | Impacto esperado | Esfuerzo |
|---|---|---|---|
| P0 | Medir cada fase del arranque | Permite localizar las esperas | Bajo |
| P0 | Activar la caché de Node | Alto en arranques sucesivos | Muy bajo |
| P0 | Paralelizar peticiones independientes | Medio o alto | Bajo |
| P0 | Diferir proveedores y conectores | Medio o alto | Bajo |
| P1 | Ajustar los reintentos de conexión | Bajo | Muy bajo |
| P1 | Restaurar la interfaz desde datos locales | Alto en tiempo hasta poder escribir | Medio |
| P1 | Dividir el paquete y diferir dependencias | Por confirmar mediante perfilado | Medio o alto |
| P2 | Diferir otros servicios internos | Por determinar | Medio o alto |

## Objetivos y validación

Los siguientes valores son objetivos propuestos para la mediana. Solo se dispone de las mediciones parciales de la sección 1.

| Hito desde la apertura de la app | Objetivo |
|---|---:|
| Primera interfaz visible | < 150 ms |
| Editor disponible para escribir | < 250 ms |
| Engine disponible en arranques sucesivos | < 500 ms |
| Primer mensaje listo para enviarse | < 800 ms |
| Reapertura con el engine activo en segundo plano | < 100 ms |

Registrar con un reloj monotónico el lanzamiento, la apertura del socket, la respuesta a `hello`, cada petición inicial, la primera ventana visible y la habilitación del editor y del envío. Separar el tiempo de respuesta del proveedor de la latencia local.

Repetir al menos 30 veces por escenario en el mismo Mac, alternando la configuración actual y la propuesta. Comparar mediana y percentil 95 para instalación nueva, arranque con datos existentes, caché caliente y reapertura con el engine activo. Comprobar también la reconexión, los borradores y el funcionamiento sin red.

La primera decisión tras estas pruebas será si la caché y los cambios en Swift bastan para alcanzar los objetivos o si merece la pena dividir el paquete del engine.
