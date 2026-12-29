# Monkey Land

Juego 3D para computadora y Meta Quest. El servidor sirve el juego y conecta jugadores por salas; la voz entre jugadores usa WebRTC.

La página usa `Monkey Land` como título y `cover.png` como imagen de portada.
Monkey Monster también está disponible en `/monkey-monster`.

## Probar en local

Requiere Node.js 22 o posterior.

```sh
npm ci
npm start
```

Abre `http://localhost:3000`. Para probar multijugador, abre el mismo enlace en dos navegadores y escribe el mismo código de sala. Los navegadores deben permitir el acceso al micrófono para usar voz.

## Desplegar en Render

El repositorio incluye `render.yaml` como configuración de Render Blueprint:

1. En Render, crea un **Blueprint** y conecta este repositorio.
2. Confirma el servicio `monkey-land` descrito en `render.yaml` y espera a que quede **Live**.
3. Comparte la URL HTTPS del servicio. Tus amigos deben abrir esa misma URL y usar el mismo código de sala.

Render necesita mantener una sola instancia porque las salas viven en la memoria del proceso. El plan gratuito puede tardar un poco en despertar tras un periodo sin actividad. Las salas y sus datos se eliminan cuando se van todos los jugadores o se reinicia el servidor.

Los códigos de sala no tienen contraseña: compártelos solo con las personas que quieras invitar. La voz usa WebRTC; algunas redes restrictivas pueden impedir conexiones de voz aunque el movimiento del juego funcione.

## Pruebas

```sh
npm test
```
