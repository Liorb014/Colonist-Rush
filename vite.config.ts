import type { Server } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import { attachGameServer } from './server/game-server';

/** Hosts online rooms on /ws inside the Vite dev and preview servers, so one command runs everything. */
function multiplayer(): Plugin {
  const attach = (http: Server | null) => {
    if (!http) return;
    const rooms = attachGameServer(http);
    http.once('close', () => rooms.close()); // Vite restarts on config changes: drop the old rooms with it
  };
  return {
    name: 'colonist-rush-multiplayer',
    configureServer: (server) => attach(server.httpServer as Server | null),
    configurePreviewServer: (server) => attach(server.httpServer as Server | null),
  };
}

export default defineConfig({
  base: './',
  server: { port: 5173 },
  plugins: [multiplayer()],
});
