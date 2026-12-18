# Revisión de la spec 56 · Software Factories en Piopio

17 de diciembre de 2026 · Propuesta de cambios para discusión

Documentos revisados — [Spec 56](56-factories.md), [diseño del constructor](../design/factories/README.md) y [maqueta](../design/factories/Factory.html).

La spec tiene una base sólida para convertir incidencias en cambios verificados. Conservaría la prueba local sin publicación, las aprobaciones de Shape y Ship, los límites de gasto y la posibilidad de detener toda la línea.

Mi principal crítica es que **el usuario tendrá que esperar hasta FA-5 para diseñar su propia cadena de producción**. Adelantaría la personalización y organizaría la evolución del producto alrededor de tres capacidades. La primera es reutilizar procesos entre proyectos. La segunda es adaptar sus etapas a cada tipo de trabajo. La tercera es coordinar varios trabajos para entregar una funcionalidad completa.

Las recomendaciones de este documento son propuestas. La [spec 56](56-factories.md) conserva las decisiones del borrador original.

## 1. Adelantar la personalización de las factories

SF3 fija seis etapas para la primera versión y reserva la posibilidad de añadirlas, eliminarlas o reordenarlas para FA-5. Con ese alcance inicial, las factories se parecen demasiado a una automatización de issues.

Desde FA-0 permitiría elegir entre varias secuencias predefinidas y configurar sus etapas. En FA-1 abriría la composición libre dentro de un catálogo limitado.

| Etapa | Función |
|---|---|
| Research | Investigar el problema y reunir contexto. |
| Specify | Escribir los requisitos y los criterios de aceptación. |
| Design | Diseñar la solución y justificar las decisiones relevantes. |
| Implement | Escribir código y pruebas. |
| Test | Ejecutar las comprobaciones y guardar evidencias. |
| Review | Revisar los cambios frente a los requisitos. |
| Approve | Solicitar una decisión humana. |
| Publish | Entregar el resultado autorizado. |

Cada etapa definiría sus instrucciones, modelo, herramientas, permisos, presupuesto, entradas y salidas. El constructor validaría el proceso antes de activarlo. Por ejemplo, cualquier cambio de código posterior a Test invalidaría las comprobaciones anteriores y obligaría a repetirlas antes de publicar.

## 2. Separar la definición de la factory de su ejecución

Introduciría dos conceptos explícitos.

| Concepto | Qué contiene |
|---|---|
| **Blueprint** | Definición reutilizable y versionada del proceso, con etapas, instrucciones, roles y criterios de calidad. |
| **Factory** | Instancia de un blueprint asociada a un proyecto, con sus fuentes de trabajo, modelos, permisos, presupuesto y entorno de ejecución. |

Un blueprint llamado *iOS App Development* podría utilizarse en cinco proyectos. Cada proyecto elegiría los modelos disponibles, los comandos de verificación y los límites que le corresponden.

Permitiría duplicar, exportar, importar y versionar blueprints. Las credenciales y los permisos permanecerían en cada proyecto. Actualizar un blueprint compartido requeriría revisar los cambios antes de aplicarlos a una factory activa.

## 3. Dar memoria propia a cada factory

Ampliaría el aprendizaje de SF13 para que la experiencia de trabajos anteriores ayude a planificar y verificar los siguientes.

- Decisiones arquitectónicas y sus motivos.
- Errores recurrentes y estrategias que han funcionado.
- Correcciones realizadas por el usuario.
- Pruebas que han detectado regresiones.
- Convenciones específicas del proyecto.

Por ejemplo, si el usuario ha corregido varias veces cómo se exportan conversaciones vacías, la factory podría proponer una prueba de regresión permanente y enlazar los trabajos que justifican el cambio.

Las modificaciones permanentes de las instrucciones seguirían necesitando aprobación. La experiencia de un proyecto se mantendría separada del blueprint compartido.

## 4. Introducir dependencias entre trabajos

La spec se centra en procesar issues independientes. Para abordar una especificación de producto completa añadiría **Initiative**, una entidad por encima de los trabajos que conserva el objetivo común, las dependencias y los criterios de aceptación del conjunto.

### Ejemplo de iniciativa de autenticación

~~~text
Crear un sistema de autenticación
├── Modelo de datos
│   ├── API de registro
│   └── API de inicio de sesión
├── Diseño de pantallas
│   ├── Registro
│   └── Inicio de sesión
└── Integración y pruebas de extremo a extremo
~~~

El modelo de datos y el diseño de pantallas pueden avanzar en paralelo. Las API dependen del modelo y las pantallas dependen del diseño. La integración espera a ambas ramas.

Piopio debería descomponer el objetivo, mostrar las dependencias, ejecutar los trabajos independientes y comprobar el producto integrado. La iniciativa se cerraría cuando un usuario pudiera registrarse e iniciar sesión en la aplicación, incluso si todas las PR individuales ya se hubieran integrado antes.

## 5. Vincular cada requisito a una evidencia

Mantendría los escenarios ocultos de SF8b. Revisaría la regla que propone ejecutar cada escenario tres veces y exigir un 100 % de éxito en los obligatorios y un 80 % global. La media puede ocultar un fallo repetido en un escenario secundario y repetir pruebas deterministas aumenta el coste sin aportar necesariamente información.

| Verificación | Política propuesta |
|---|---|
| Compilación | Obligatoria cuando corresponda al proyecto. |
| Tests existentes | Obligatorios. |
| Criterios de aceptación | Todos los críticos deben cumplirse. |
| Regresiones | Ninguna nueva respecto a la versión base. |
| Seguridad | Sin hallazgos bloqueantes. |
| Escenarios secundarios | Umbral configurable y desglose de fallos por escenario. |
| Rendimiento | Comparación con la versión anterior bajo condiciones equivalentes. |

Repetiría las pruebas no deterministas y las que produzcan resultados inconsistentes. Conservaría los intentos fallidos para que una repetición satisfactoria no oculte inestabilidad.

**Cada criterio del brief debería tener una evidencia asociada.** La tarjeta de Ship mostraría qué se comprobó, con qué prueba, en qué revisión y con qué resultado. Un requisito crítico sin evidencia quedaría pendiente de verificación.

## 6. Resolver los riesgos técnicos antes de FA-0

| Prioridad | Riesgo | Cambio recomendado |
|---|---|---|
| Alta | SF20 promete publicar exactamente una vez, incluso tras un reinicio. | Registrar la intención antes de publicar, asignar un identificador persistente a cada operación y comprobar el estado remoto antes de reintentar. Si el resultado sigue siendo incierto, detener el reintento. |
| Alta | El ciclo actual de PR puede publicar correcciones al margen de la factory. | Centralizar en Ship las publicaciones de trabajos gestionados por una factory. Compartir el contador de reparaciones y respetar la parada de la línea. |
| Alta | SF18 permite reutilizar una prueba si el borrador sigue igual. | Comprobar también la revisión base, el contenido de la issue, el brief aprobado, el commit probado y el estado del worktree. Invalidar los pasos afectados por cambios. |
| Alta | SF11 promete límites estrictos mediante estimaciones. | Reservar por petición, incluir costes auxiliares, persistir las reservas pendientes y reconciliarlas tras un reinicio. Si el coste máximo no se puede acotar, explicitar esa limitación antes de ejecutar. |
| Media | Dos trabajos pueden modificar los mismos archivos simultáneamente. | Detectar solapamientos, coordinar la integración y repetir las verificaciones cuando cambie la base. |
| Media | Falta una política para trabajos abandonados. | Definir caducidad, limpieza y recuperación de worktrees, preservando cambios sin guardar y evidencias. |

### Observaciones sobre el motor actual

**Correcciones y publicación.** El [ciclo de pull requests](../../packages/engine/src/sessions/pull-requests.ts#L191) puede hacer push automáticamente al terminar una corrección. Además, tiene un [límite propio de tres intentos](../../packages/engine/src/sessions/pull-requests.ts#L25). SF8 establece dos retornos automáticos compartidos por Prove y Review. Si ambos mecanismos se ejecutan por separado, la factory pierde el control de cuántas reparaciones se realizan y de cuándo se publica. Para sus trabajos, el ciclo de PR debería comunicar los eventos a la factory y dejar que esta decida cómo continuar.

**Entrada de issues.** El [conector GitHub](../../packages/engine/src/github.ts#L330) consulta una página de 50 elementos y después descarta las PR. Para garantizar SF16 y SF17 hacen falta paginación, seguimiento de elementos procesados y un registro de qué issues ya cumplían el filtro al activar la factory.

**Recuperación tras fallos.** El [método que crea una PR](../../packages/engine/src/github.ts#L281) hace el push y después solicita la apertura de la PR. Probaría explícitamente dos interrupciones, una entre ambas operaciones y otra después de que GitHub acepte la PR pero antes de que Piopio guarde la respuesta.

**Presupuestos.** El [registro de uso](../../packages/engine/src/ledger.ts) ya contabiliza las peticiones y el [presupuesto mensual](../../packages/engine/src/budget.ts) controla el trabajo en segundo plano. SF11 necesita además reservar gasto antes de lanzar peticiones simultáneas y definir cómo interactúan los límites del trabajo, de la factory y de Piopio.

## 7. Cambiar el roadmap

Adelantaría las capacidades que permiten al usuario diseñar procesos propios. Mantendría la autonomía de publicación para cuando el sistema haya demostrado que puede recuperarse de fallos y verificar lo que entrega.

| Fase | Alcance propuesto |
|---|---|
| **FA-0** | Constructor, blueprints básicos, ejecución local, prueba individual, aprobaciones, presupuestos y parada manual. |
| **FA-1** | Composición de etapas, recuperación tras reinicios y gestión de conflictos. |
| **FA-2** | Escenarios independientes, criterios de aceptación y evidencias por requisito. |
| **FA-3** | Iniciativas, descomposición de objetivos y dependencias entre trabajos. |
| **FA-4** | Memoria, aprendizaje y métricas. |
| **FA-5** | Cloud y funcionamiento autónomo con merge condicionado. |

En FA-0 ya exigiría que un reinicio no duplique una publicación ni pierda una reserva. FA-1 ampliaría esa garantía a la reanudación general de las etapas configurables.

## 8. Resolver las preguntas abiertas de la spec

| Pregunta | Recomendación |
|---|---|
| ¿Cómo llamar a la sección? | **Factories**. |
| ¿Dónde guardar los escenarios? | Almacenamiento privado de Piopio con exportación opcional. |
| ¿Cuántas veces ejecutar cada escenario? | Una vez por defecto. Repetir si existe variabilidad o aparecen resultados inconsistentes. |
| ¿Dónde mostrar los trabajos integrados? | **Shipped** dentro de **History**. Reservar **Numbers** para analítica. |
| ¿Cuándo habilitar Lights out? | Progresivamente, según el volumen de trabajos verificados y sus resultados. Cuatro semanas con poca actividad aportan escasa evidencia. |
| ¿En qué entornos permitirlo? | Mac y servidor, siempre que ambos puedan garantizar el aislamiento y las condiciones de publicación. |
| ¿Qué alcance tiene una factory? | Un proyecto por factory al principio. Un proyecto puede tener varias factories y compartir blueprints con otros proyectos. |

## Visión de producto

El objetivo sería que el usuario pudiera pedir algo así.

> Quiero crear una aplicación de gestión de gastos para iOS. Utiliza SwiftUI, SwiftData y CloudKit. Dispones de 50 dólares de presupuesto. Consulta conmigo las decisiones de producto y enséñame cada funcionalidad terminada.

Piopio debería poder construir una factory adecuada, generar la especificación funcional, descomponerla en trabajos, organizar sus dependencias, implementar y verificar cada funcionalidad, presentar versiones ejecutables e incorporar las decisiones del usuario.

Para acercarse a esa experiencia, priorizaría **blueprints reutilizables, etapas configurables e iniciativas con dependencias**. Mediría el progreso por los minutos de atención humana necesarios para integrar un cambio, junto con los trabajos fallidos, las regresiones y el coste de entrega.
