// SRS-NFR-111: when a database or server call fails, its details (the
// database's message and code, table and constraint names) are logged here on
// the server, and the browser gets only a plain message for the player.
/** What the player sees when the server itself isn't set up (a missing setting). */
export const SERVER_UNAVAILABLE = 'This is not available right now. Please try again later.';

/**
 * A server setting (an environment variable, or the database credentials)
 * is missing. Which one is logged here; the reply never names it, since
 * setting names tell an attacker how the server is built.
 */
export function serverNotConfigured(where: string, setting: string, status = 500, body: Record<string, unknown> = {}): Response {
  console.error(`${where}: ${setting} is not configured`);
  return Response.json({ ...body, error: SERVER_UNAVAILABLE }, { status });
}

export function serverError(where: string, error: unknown, message: string, status = 500): Response {
  const detail =
    error && typeof error === 'object' && 'message' in error ? String((error as { message: unknown }).message) : String(error);
  console.error(`${where}:`, detail);
  return Response.json({ error: message }, { status });
}
