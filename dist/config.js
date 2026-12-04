/*
 * Configuración pública de Horda del Garaje.
 *
 * Este archivo se publica tal cual (por ejemplo en GitHub Pages) y se puede editar sin
 * recompilar el juego. Solo admite datos públicos:
 *   - supabaseUrl:      https://TU-PROYECTO.supabase.co
 *   - supabaseAnonKey:  la clave "anon" del proyecto (segura en el navegador).
 *   - wsUrl:            opcional, wss://tu-servidor/ws para el servidor dedicado.
 *
 * NUNCA pongas aquí la clave service_role ni secretos de administrador.
 * Si dejas los valores vacíos, el juego funciona en práctica local y la pantalla
 * "Conexión" permite pegar los datos (se guardan solo en el navegador).
 */
window.__GARAJE_CONFIG__ = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  wsUrl: '',
}
