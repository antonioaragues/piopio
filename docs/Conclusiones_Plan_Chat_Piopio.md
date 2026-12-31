# Piopio · Conclusiones de las pruebas del plan en el chat

30 de diciembre de 2026 · macOS Debug · Rama main

**Mantendría el diseño del plan y corregiría primero qué información queda visible al plegar el turno.** Los tres modelos mostraron correctamente el plan de cuatro pasos, trasladaron la pastilla al continuar de 2/5 a 5/5 y dejaron la siguiente pregunta sin pastilla. Sin embargo, al terminar un turno, el usuario puede perder de vista la respuesta, un servidor activo o un comando fallido.

## Qué corregiría antes de darlo por cerrado

### 1. Mantener visible la respuesta útil

En el caso 5, Claude Code escribió los resultados de tres lecturas, marcó las tareas como hechas y añadió una confirmación. Piopio mostró solo la confirmación, que remitía al usuario a la respuesta anterior, ya plegada. DeepSeek repitió el contenido y Sonnet 5.5 terminó con la actualización de la lista.

`TurnFold.of` elige el último texto como respuesta. La regla funciona cuando el modelo termina con una herramienta. Si añade una confirmación, la respuesta sustantiva pasa a la actividad plegada.

**Criterio de aceptación.** Con los tres órdenes de eventos, el contenido de las lecturas debe verse una sola vez sin abrir la actividad. La frase de progreso del caso 1 debe seguir plegada. Probar primero si basta con conservar juntos los textos separados únicamente por actualizaciones de la lista y eliminar duplicados exactos.

Evidencia en el ZIP — `results/cc05.json`, `results/ds5.json`, `results/or5.json`. En el primer intento de Claude Code en modo de solo lectura, el modelo no creó la lista. El fallo se reprodujo al repetir en Auto-edit.

### 2. Mostrar el recibo aunque el turno solo contenga un comando

En el caso 2, Sonnet 5.5 arrancó el servidor y Summary indicó una tarea activa. Faltaba el recibo bajo la respuesta. DeepSeek sí mostró «1 background task».

`TurnFold.of` omite los turnos sin un elemento `steps`. El comando de Sonnet llegó como `tool` independiente. Al faltar la asociación entre respuesta y actividad, `ItemRenderer.turnReceipt` no pudo construir el recibo.

**Criterio de aceptación.** Con y sin `steps`, el chat y Summary deben mostrar la misma tarea mientras siga activa. Al detenerla, debe desaparecer del recibo. Una lectura simple debe seguir sin recibo.

Evidencia — `results/or2.json` y `results/ds2.json`. El estado en ejecución se verificó en pantalla.

### 3. Comunicar el fallo de un comando aunque la actividad esté plegada

El caso 9 ejecutó `sleep 5 && exit 3`. Sonnet 5.5 mostró «failed · exit 3» directamente. DeepSeek solo lo mostró al desplegar la actividad. Con Claude Code, incluso el detalle decía «ran in the background», aunque la respuesta informó del código 3.

Hay dos problemas distintos. `TurnFold.processId` reconoce el formato de Piopio y no el identificador de Claude Code. Sin un proceso asociado, `ItemRenderer.backgroundStatus` devuelve un estado genérico. Además, cuando el fallo sí se conoce, la cabecera puede ocultarlo. Revisaría `ToolWords.turnLine` e `ItemRenderer.stepsCard` para ese segundo problema.

**Criterio de aceptación.** Al finalizar, el usuario debe poder ver el fallo y el código 3 sin desplegar la actividad. En Claude Code hay que asociar la notificación de finalización con el comando original. Reconocer el identificador por sí solo no proporciona el resultado.

Evidencia — `results/cc9.json`, `results/ds9.json`, `results/or9.json`.

## Resultados por escenario

| Caso | Claude Code Sonnet 5.6 | OpenRouter Sonnet 5.5 | DeepSeek V4.1 Flash 1214 |
|---|---|---|---|
| 1. Cuatro pasos y dos archivos | Correcto | Correcto | Correcto |
| 2. Servidor en segundo plano | No aplica | Falta recibo | Correcto |
| 3. Lectura sin lista | Correcto | Correcto | Correcto |
| 4. Una herramienta | Correcto | Correcto | Correcto |
| 5. Cierre posterior al texto | Respuesta oculta | Correcto | El modelo repitió la respuesta |
| 6. Continuar el plan | Correcto | Correcto | Correcto |
| 7. Pregunta independiente | Correcto | Correcto | Correcto |
| 8. Aprobación en Ask | Correcto | Correcto | Correcto |
| 9. Salida 3 | Falta el estado de fallo | Correcto | Fallo visible solo al desplegar |
| 10. Cuatro operaciones en tres archivos | Agrupación correcta | Agrupación correcta | Agrupación correcta |

## Qué conservaría y cómo verificarlo

- **Continuidad del plan.** Al reproducir el historial real con `ClaudeTaskTracker.replay`, las cuatro actualizaciones posteriores coincidieron con los elementos guardados. Mantendría esa prueba de regresión.
- **Agrupación por archivo.** `TurnFold.changes` agrupó correctamente las cuatro operaciones. En el archivo editado dos veces, Claude Code registró +4/−2 y los otros modelos +2/−0. Ambos dan dos líneas netas. Antes de cambiar el cálculo, decidiría si el recibo debe medir las operaciones acumuladas o la diferencia final.
- **Cobertura.** Se enviaron los prompts desde la app Debug activa en una carpeta temporal. Se reconstruyeron 39 snapshots, incluidos reintentos y estados intermedios, con TestClient y un motor temporal. Las aprobaciones y los procesos activos se comprobaron en la interfaz. El test Swift reproduce también las anomalías observadas, por lo que su ejecución satisfactoria no implica que todos los escenarios sean correctos.

Antes de cambiar la interfaz, validaría con una maqueta cómo mostrar la respuesta seguida de una confirmación y cómo señalar un fallo en la cabecera plegada.
