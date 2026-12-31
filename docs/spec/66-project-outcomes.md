# 66 · Desarrollo orientado a resultados en Piopio

**Propuesta de producto y diseño, pendiente de decisión e implementación.** Un proyecto puede tener varios objetivos persistentes. El coordinador investiga, prueba cambios y mide sus efectos. Con esa evidencia decide si conviene seguir, esperar, cambiar de estrategia o pedir una decisión. El usuario conserva el control sobre la meta, los límites y la publicación.

La propuesta usa `Outcome` para la entidad del proyecto y **Objetivos** (*Goals*) para la interfaz. Las cifras de los ejemplos son ilustrativas. Los bocetos representan una posible interfaz de Mac.

## 1. La experiencia que queremos

> Quiero que desde que abro Piopio hasta que puedo enviar el primer mensaje pase menos de un segundo. El consumo de memoria puede crecer como máximo un 5 %. Tienes una semana, 30 USD y hasta diez experimentos. Consúltame antes de cambiar de estrategia.

El coordinador acuerda cómo comprobarlo, mide el punto de partida y abre un hilo para el primer experimento. Al volver al día siguiente, el usuario puede ver cuánto ha mejorado el arranque, qué se ha descartado y qué decisión tiene pendiente.

> Hemos pasado de 3,20 a 1,60 s. Reducir el paquete del motor apenas ahorró 30 ms, dentro de la variación de las pruebas. He descartado ese intento. La interfaz sigue esperando al catálogo completo después de validar el modelo elegido. ¿Probamos a habilitar el envío en cuanto ese modelo esté listo?

La pregunta sigue siendo cuánto tarda el **primer envío**. Que aparezca antes el editor, que arranque el motor o que se integre una rama son señales intermedias. El [análisis de arranque de Piopio](../PioPio-optimizacion-arranque.md) ilustra por qué importa esta distinción. Su prueba preliminar llegó al intento de abrir el socket. Falta medir la experiencia completa para fijar una referencia válida.

## 2. Qué pertenece al proyecto

**El proyecto conserva el objetivo. El coordinador dirige los intentos.** Las conversaciones se pueden cerrar, el contexto se puede compactar y el modelo puede cambiar. La definición de éxito y el historial siguen disponibles.

```text
Proyecto Piopio
├── Coordinador
│   ├── Peticiones habituales
│   └── Hilos de trabajo
└── Objetivos
    ├── Primer envío en menos de 1 s
    │   ├── Criterio, límites y permisos
    │   ├── Referencia y mediciones
    │   ├── Hipótesis y experimentos → enlaces a hilos, cambios y pruebas
    │   └── Decisiones y aprendizajes
    ├── Mejorar la activación
    └── Recuperar todas las sesiones
```

- Una petición puede resolverse en un hilo sin crear ningún objetivo. Un objetivo puede dar lugar a varias peticiones y experimentos.
- Cada experimento conserva su hipótesis, el cambio probado, la versión de referencia, el coste, la evidencia y la decisión. Un hilo terminado puede corresponder a una hipótesis refutada.
- El motor guarda los objetivos por identificador de proyecto, separados del [registro de peticiones del coordinador](../../packages/engine/src/sessions/coordinators.ts). Hoy ese registro se borra al quitar el coordinador.
- Si se quita el coordinador, los objetivos activos se pausan. Se conservan las mediciones, las decisiones y las referencias a los cambios. Al añadir otro, el usuario elige cuáles reanudar. Antes de lanzar trabajo, el nuevo coordinador comprueba qué hilos siguen en curso.
- En proyectos sin coordinador, el menú del proyecto permite consultar los objetivos guardados y ofrece añadir un coordinador para perseguirlos. Un proyecto que nunca ha usado objetivos mantiene su aspecto actual.

## 3. Dos alternativas de interfaz

### A. Objetivos junto a Hilos en el coordinador · recomendada para el MVP

Hoy la [fila del proyecto](../../apps/mac/App/Piopio/ProjectPage.swift) despliega las conversaciones y los ajustes se abren en una hoja. Aprovecharíamos el [panel de hilos](../../apps/mac/App/Piopio/ThreadsPanel.swift) y la conversación que ya existe.

```text
Proyectos          │ Coordinador / Piopio          │  Hilos  [Objetivos]
                   │                               │
⌄ Piopio           │ Hemos pasado de 3,20 a        │ ‹ Todos         + Nuevo
  Coordinador  1   │ 1,60 s. El último cambio      │ Primer envío en menos de 1 s
  Diseño del menú  │ apenas ahorró 30 ms.          │ Necesita tu decisión
  Permisos de red  │                               │
                   │ ¿Probamos a cargar el resto   │ Actual 1,60 s   Meta < 1 s
› Ambientia        │ del catálogo después de       │ Inicial 3,20 s
                   │ habilitar el envío?           │ 8,40 de 30 USD · 5 días
                   │                               │
                   │ [Probar el cambio]            │ Experimentos
                   │ [Seguir con el motor]         │ ✓ Caché de Node      −0,42 s
                   │                               │ ✓ En paralelo        −0,87 s
                   │                               │ ✓ Historial          −0,31 s
                   │                               │ – Paquete         Descartado
                   │                               │
                   │ Escribe al coordinador…       │ [Cómo se mide]   [Pausar]
```

**Objetivos** abre la lista del proyecto. Cada fila muestra el resultado actual, la meta y el estado. Las decisiones pendientes aparecen primero. Al abrir una fila, el detalle ocupa el mismo panel y la conversación permanece visible.

- **Nuevo objetivo** abre un borrador. También se puede empezar escribiendo al coordinador. Si la petición es ambigua, el coordinador pregunta cómo se reconocerá el éxito.
- **Cómo se mide** muestra la fuente, el procedimiento, la muestra, la última medición válida y las restricciones. Una curva corta muestra las mediciones comparables frente a la meta. Evitaríamos presentar un porcentaje de tareas completadas como progreso del resultado.
- **Experimentos** permite desplegar cada intento, ver por qué se conservó o descartó y saltar a su hilo. Desde el hilo se vuelve al objetivo.
- **Probar el cambio** registra la decisión y abre el siguiente hilo dentro de los permisos acordados. **Seguir con el motor** pide otra hipótesis dentro de la estrategia actual. El usuario también puede responder con sus propias palabras.
- **Pausar** detiene nuevas acciones y conserva el estado. **Reanudar** revisa el presupuesto, el plazo y la vigencia de la última medición antes de continuar.

El indicador del coordinador y **Home** señalan la misma decisión pendiente. Resolverla en un sitio la retira del otro. El usuario recibe avisos por decisiones, bloqueos y resultados relevantes.

### B. Objetivos como sección del proyecto

```text
Proyectos          │ Objetivos / Piopio                            [+ Nuevo]
                   │
⌄ Piopio           │ Primer envío       │ Primer envío en menos de 1 s
  Coordinador      │ 1,60 s · Decidir   │ 3,20 s → 1,60 s    Meta < 1 s
  Objetivos    1   │                    │
  Diseño del menú  │ Activación         │ ¿Cambiamos de estrategia?
  Permisos de red  │ 54 % · Observando  │ [Probar el cambio] [Seguir con el motor]
                   │                    │
› Ambientia        │ Recuperar sesiones │ Historial de experimentos
                   │ 50/50 · Verificado │ [Ver en el coordinador]
```

Esta variante facilita comparar varios objetivos y revisar su historial sin abrir el chat. Añade una entrada permanente bajo el proyecto y obliga a decidir dónde ocurre cada conversación. La elegiríamos si el uso habitual fuese revisar una cartera de objetivos. Para empezar, la opción A mantiene juntas la decisión y la evidencia. Ambas comparten el mismo modelo de datos.

## 4. Cómo se define el éxito

El borrador recoge lo que quiere conseguir el usuario, qué evidencia aceptará, qué debe proteger Piopio y hasta dónde puede actuar. Si falta una medición inicial, la primera tarea es obtenerla.

| Campo | Ejemplo de arranque |
|---|---|
| Resultado | Poder enviar el primer mensaje antes de un segundo |
| Medida | Mediana entre abrir la app y tener el envío realmente operativo |
| Procedimiento | 20 arranques en frío por versión, en el mismo Mac, con el mismo perfil y modelo |
| Referencia | 3,20 s en la versión inicial del ejemplo |
| Restricciones | Memoria máxima hasta un 5 % por encima de la referencia y pruebas funcionales superadas |
| Límites | 7 días, 30 USD y 10 experimentos |
| Autonomía | Probar cambios aislados y consultar antes de pivotar o integrar |
| Verificación final | Repetir la prueba en la versión integrada y adjuntar los resultados |

Para una meta cualitativa se acuerdan casos, una rúbrica o una validación humana. Si cambia el criterio, se guarda una nueva versión con el motivo y quién la aprobó. Las mediciones incompatibles se muestran por separado.

## 5. El ciclo de trabajo

```mermaid
flowchart TD
    A[Acordar el objetivo y los límites] --> B[Medir la referencia]
    B --> C[Priorizar hipótesis por impacto, coste y riesgo]
    C --> D[Ejecutar un experimento aislado]
    D --> E[Medir y comprobar restricciones]
    E --> F{¿Hay evidencia suficiente?}
    F -->|No| G[Esperar datos o reparar la medición]
    G --> E
    F -->|Sí| H{¿Se cumple el criterio?}
    H -->|Sí| I[Verificar en la versión acordada]
    I -->|Confirmado| J[Cerrar con evidencia]
    I -->|No confirmado| K[Registrar qué falló]
    H -->|No| K
    K --> L{¿Qué conviene hacer?}
    L -->|Iterar| C
    L -->|Pivotar| M[Revisar la estrategia y los permisos]
    M --> C
    L -->|Límite o decisión pendiente| N[Pausar y consultar]
    N -->|Reanudar| C
    N -->|Abandonar| O[Cerrar con el aprendizaje]
```

Antes de iniciar o reanudar cualquier paso, el motor comprueba permisos, plazo y presupuesto. El coste acumulado incluye los intentos fallidos, mediciones, revisiones y trabajo delegado, sin contar dos veces una misma llamada. Si varios hilos comparten presupuesto, cada uno debe reservar gasto antes de empezar.

### Evidencia y memoria experimental

| Intento | Mediana observada | Decisión |
|---|---:|---|
| Referencia | 3,20 s | Guardar el procedimiento y la versión |
| Caché de Node | 2,78 s | Conservar la mejora de 420 ms |
| Peticiones en paralelo | 1,91 s | Conservar la mejora de 870 ms |
| Carga diferida del historial | 1,60 s | Conservar la mejora de 310 ms |
| Reducir el paquete | 1,57 s | Descartar los 30 ms por estar dentro del ruido. La referencia vigente sigue en 1,60 s |

Cada comparación se hace contra la mejor versión aceptada que cumple las restricciones. Se conservan también los datos de los intentos descartados. Repetir uno requiere explicar qué ha cambiado.

El evaluador puede ser un benchmark, un conjunto de pruebas, una consulta, una API de analítica, una interacción real con la app o una revisión humana. Otro modelo puede aplicar una rúbrica. La declaración de éxito del agente que hizo el cambio necesita el respaldo del criterio pactado.

### Cuándo pivotar y quién decide

Tres intentos sin mejora apreciable podrían activar una revisión. También la justificarían una hipótesis refutada, rendimientos decrecientes, un coste desproporcionado o descubrir que la métrica mide otra cosa. El umbral se acuerda para cada objetivo.

| Decisión | Autonomía propuesta |
|---|---|
| Cambiar la implementación dentro del experimento | El coordinador puede hacerlo dentro de los permisos concedidos |
| Cambiar de hipótesis o estrategia manteniendo la meta | Automático si se autorizó. En el ejemplo requiere consulta |
| Cambiar la meta, el evaluador, el plazo o el presupuesto | Aprobación explícita del usuario |
| Integrar, desplegar o descartar cambios de forma irreversible | Se mantienen los permisos y las aprobaciones de cada operación |
| Abandonar el objetivo | El coordinador recomienda y el usuario decide |

La propuesta de pivote explica qué ha fallado, qué nueva evidencia hay, qué se probaría después, cuánto podría costar y qué se mantendría igual.

### Esperar también forma parte del trabajo

Un objetivo de activación podría buscar pasar del 42 % al 65 % de nuevas instalaciones que completan su primera conversación el mismo día. Tras publicar una mejora, el coordinador deja el objetivo en **Esperando datos** hasta reunir la muestra acordada o llegar a la fecha de revisión.

El motor guarda el evento o la fecha que lo reactivará. Mientras espera, evita arrancar turnos del modelo en bucle. Al despertar comprueba la versión desplegada, la población expuesta y la calidad de la muestra. Si la comparación no permite atribuir el cambio a la intervención, deja constancia de la incertidumbre.

Los estados visibles serían **Borrador**, **En curso**, **Esperando datos**, **Necesita tu decisión**, **En pausa**, **Verificado** y **Abandonado**. Un pivote es una decisión en el historial del mismo objetivo.

## 6. Qué existe y qué falta

| Pieza actual | Qué reutilizaríamos | Qué habría que añadir |
|---|---|---|
| [`/goal`](../../packages/extensions/src/goal.ts) | Objetivo persistente de sesión, comprobaciones entre rondas, pausa y continuación. Inicialmente 25 rondas y un umbral de 5 USD | Objetivo de proyecto que abarque múltiples sesiones y exija evidencia verificable |
| [Coordinator](../../packages/engine/src/tools/coordinator.ts) | Registro de peticiones, delegación, informes, revisión y decisiones | Elegir el próximo experimento dentro del alcance autorizado y recordar lo aprendido |
| [Hilos](../../packages/engine/src/sessions/children.ts) y [panel de Mac](../../apps/mac/App/Piopio/ThreadsPanel.swift) | Trabajo aislado en proyectos Git, inspección y revisión | Relación entre hilo, experimento y objetivo, con navegación de ida y vuelta |
| [Factories](../../packages/engine/src/factories/model.ts) | Procesos repetibles, comprobaciones y evidencia de cambios | Seguimiento del efecto tras integrar o desplegar |
| [Automations](../../packages/engine/src/automations/service.ts) y [ejecuciones de agentes](../../packages/runtime/src/agents/proactive.ts) | Horarios, eventos y ejecuciones registradas | Reactivación del objetivo al llegar evidencia, sin duplicar intentos |
| [Registro de costes](../../packages/engine/src/ledger.ts) | Costes por sesión y trabajo delegado | Presupuesto compartido por objetivo y acumulado entre experimentos |

La [especificación 46](46-agents-that-improve.md) propone metas y revisión periódica para agentes persistentes. Aquí la unidad de seguimiento es el proyecto. El diseño amplía el [coordinador de la especificación 61](61-coordinator.md) y conserva la diferencia entre una petición autorizada y una idea que Piopio debe proponer.

## 7. MVP y evolución

Empezaríamos por **un objetivo de ingeniería medible con un comando local**. El primer caso sería optimizar el arranque de Piopio. Este ejemplo muestra una posible vía rápida para crear el mismo borrador que se abriría desde la interfaz. Tanto el comando como el script son propuestas.

```text
/outcome Reduce el tiempo hasta poder enviar el primer mensaje a menos de 1 s.
Mídelo con scripts/benchmark-startup.sh.
No aumentes el uso máximo de memoria más de un 5 %.
Límite de 30 USD, siete días y diez experimentos.
Pregúntame antes de cambiar de estrategia.
```

### Criterios de aceptación del MVP

- [ ] Crear y consultar varios objetivos desde el coordinador. Cada uno conserva criterios, límites e historial al cerrar y reabrir Piopio.
- [ ] Medir la versión inicial antes de proponer una mejora. Si la prueba falla, mostrar el bloqueo y conservar la última referencia válida.
- [ ] Ejecutar un experimento cada vez por objetivo, enlazar su hilo y comparar el resultado con la referencia.
- [ ] Registrar un intento descartado sin modificar la mejor medición aceptada. Mostrar qué se aprendió.
- [ ] Detectar estancamiento y presentar una decisión de pivote. Aceptarla conserva el objetivo y abre el siguiente hilo una sola vez.
- [ ] Pausar al agotar cualquier límite. Reiniciar la app o cambiar de modelo conserva el gasto y el número de intentos.
- [ ] Impedir el cierre como verificado si se incumple una restricción o falta la comprobación final.
- [ ] Quitar el coordinador, añadir otro y poder recuperar los objetivos sin duplicar trabajo.

Después ampliaríamos los evaluadores a **calidad**, por ejemplo resolver 95 de 100 casos reproducibles, y finalmente a **producto y negocio**, con datos posteriores al despliegue, periodos de observación y validación de la atribución.

### Decisiones abiertas

1. ¿Basta con la pestaña del coordinador o merece la pena una sección del proyecto desde el inicio?
2. ¿Qué cambios de estrategia se pueden autorizar de antemano y cuáles deberían volver siempre al usuario?
3. ¿Cómo priorizar objetivos que compiten por los mismos archivos, recursos o presupuesto?
4. ¿Qué evidencia se guarda localmente y qué resumen se comparte con otros colaboradores del proyecto?
