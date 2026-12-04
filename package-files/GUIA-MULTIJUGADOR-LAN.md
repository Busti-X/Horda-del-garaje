# Guía rápida: jugar Horda del Garaje por LAN

Esta modalidad permite jugar con hasta 4 personas conectadas a la misma red local (misma Wi‑Fi o Ethernet). No necesita Supabase, Internet durante la partida, cuenta ni abrir puertos del router. El equipo anfitrión ejecuta el servidor y mantiene el juego disponible; si se cierra, la sala termina.

## Antes de empezar

- Un computador anfitrión con **Node.js 22 o superior** y **pnpm 10**.
- El juego descomprimido en ese equipo y conexión de los equipos a la misma red privada. Eviten la Wi‑Fi de invitados.
- Para la primera instalación de dependencias sí se necesita Internet.

## 1. Preparar el servidor (solo la primera vez)

Abre una terminal en la carpeta del juego y ejecuta:

```bash
pnpm install
pnpm --dir server install
```

## 2. Iniciar la partida LAN

En esa misma carpeta ejecuta:

```bash
pnpm lan
```

Deja la terminal abierta durante toda la partida. El servidor compila el juego y lo sirve en el puerto TCP **2567**. En el computador anfitrión abre `http://localhost:2567`.

Si el puerto 2567 ya está ocupado, inicia en otro puerto. En Linux/macOS:

```bash
PORT=2568 pnpm lan
```

En Windows PowerShell:

```powershell
$env:PORT=2568; pnpm lan
```

Usa ese mismo puerto en las direcciones de todos los participantes.

## 3. Permitir el acceso en la red local

Cuando el firewall pregunte, permite Node.js en **redes privadas**. Si no aparece el aviso, autoriza conexiones entrantes TCP al puerto 2567 (o 2568) en el perfil privado. No abras ni reenvíes puertos del router y no expongas este servidor a Internet.

## 4. Encontrar la IP del anfitrión

Busca la IP privada del computador que ejecuta `pnpm lan` (no uses `127.0.0.1`):

- **Windows:** abre Símbolo del sistema, ejecuta `ipconfig` y copia la “Dirección IPv4” del adaptador Wi‑Fi/Ethernet activo.
- **macOS:** abre Terminal y ejecuta `ipconfig getifaddr en0`; si no devuelve una dirección, revisa Ajustes del Sistema → Red.
- **Linux:** ejecuta `ip addr` y busca `inet` en la interfaz Wi‑Fi/Ethernet activa.

Por ejemplo, si la IP es `192.168.1.20`, comparte `http://192.168.1.20:2567` (cambia el puerto si elegiste otro). Cada invitado abre esa dirección en un navegador de escritorio reciente.

## 5. Crear y entrar a la sala

1. En el computador anfitrión, escribe su nombre y elige **Crear sala LAN**.
2. Comparte con tus amigos el código de seis caracteres que aparece.
3. Cada invitado escribe su propio nombre y ese código, y selecciona **Unirse LAN**.
4. Confirmen que todos aparezcan en la sala. Solo el anfitrión puede iniciar la partida.
5. Para salir, usa **Salir**. Si el anfitrión cierra el juego o detiene el servidor con `Ctrl+C`, la sala se cierra para todos.

## Si alguien no puede conectarse

- Comprueba que ambos computadores estén en la misma Wi‑Fi/red y no en una red de invitados con aislamiento de dispositivos.
- Confirma que los invitados usen la IP privada correcta del anfitrión, no `localhost`, y el mismo puerto.
- Revisa la autorización del firewall para conexiones TCP entrantes al puerto usado.
- Desde el equipo invitado abre `http://IP-DEL-ANFITRIÓN:2567/healthz` (sustituye IP y puerto). La respuesta esperada contiene `"ok":true`.
- Si la página abre pero la conexión LAN falla, en la pantalla **Conexión** se puede poner el servidor Colyseus LAN como `http://IP-DEL-ANFITRIÓN:2567`.

Las salas viven solo mientras está activo el proceso del servidor; no se guardan partidas ni progreso al cerrarlo. Usa esta modalidad solo con personas de confianza en tu red local.
