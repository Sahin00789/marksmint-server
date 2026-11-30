import type { FastifyPluginAsync } from 'fastify';

/**
 * Lightweight realtime channel used by the client connection indicator.
 * It carries only liveness messages — never tenant or user data.
 */
export const serverStatusRoutes: FastifyPluginAsync = async (app) => {
  app.get('/status/ws', { websocket: true }, (socket) => {
    const send = (payload: object) => {
      if (socket.readyState === 1) socket.send(JSON.stringify(payload));
    };

    send({ type: 'status', status: 'connected', timestamp: new Date().toISOString() });

    socket.on('message', (raw: unknown) => {
      if (String(raw) === 'ping') {
        send({ type: 'pong', timestamp: new Date().toISOString() });
      }
    });
  });
};
