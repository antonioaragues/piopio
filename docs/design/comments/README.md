# Comentar lo que ves

`Options.html` ([artifact](https://claude.ai/artifact/1A5C5yUj1ksB2myiWMzSkP)), 2026-12-31: dos direcciones para
comentar sobre un mock o sobre la app web en la pestaña **Vista** (docs/spec/71, fase C0), antes de escribir código.

- **A, el hilo en la vista:** escribes en un globo junto a la chincheta y la respuesta de Piopio llega al mismo globo,
  con su estado. Una bandeja abajo cuenta lo abierto y lo que espera por ti, con **Resolve done** y **Send**. La
  conversación solo lleva un resumen.
- **B, los comentarios en la conversación:** la vista solo enseña dónde está cada uno (número y estado). Comentar
  añade un chip numerado al compositor, y Piopio contesta al final de su turno en un bloque **Comments**, una fila por
  comentario con **Before**, **Resolve** y **Reply**.

Las dos comparten las chinchetas (ancladas al elemento, dibujadas por Piopio encima de la página) y estos estados: el
modo Comentar, los borradores, una pregunta de Piopio en una chincheta azul, la app web en la vista previa, Hecho con
antes y después, y la lista con un comentario sin sitio.

Colores: verde para Hecho, yema para lo que espera por ti (Pregunta), gris para No hecho, azul solo para lo de Piopio.

**El usuario eligió A** (2026-12-31). Se construye en la fase C1 de la spec 71.
