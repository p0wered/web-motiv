import {
  createStatusRequestSchema,
  idParamsSchema,
  updateStatusRequestSchema,
} from '@webmotiv/shared';
import type { FastifyInstance } from 'fastify';
import { parseInput, parseParams } from '../http/errors.ts';
import type { StatusesService } from '../statuses/statuses-service.ts';
import { actorOf } from './users-routes.ts';

export function registerStatusesRoutes(api: FastifyInstance, statuses: StatusesService): void {
  const access = { config: { access: 'templates.manage' as const } };

  // Справочник нужен всем: статусы видны в заказах и выбираются на своём этапе.
  api.get('/statuses', { config: { access: 'authenticated' } }, async () => statuses.list());

  api.post('/statuses', access, async (request, reply) => {
    const body = parseInput(createStatusRequestSchema, request.body);
    return reply.code(201).send(statuses.create(body, actorOf(request)));
  });

  api.patch('/statuses/:id', access, async (request) => {
    const { id } = parseParams(idParamsSchema, request.params);
    const body = parseInput(updateStatusRequestSchema, request.body);
    return statuses.update(id, body, actorOf(request));
  });

  api.delete('/statuses/:id', access, async (request, reply) => {
    const { id } = parseParams(idParamsSchema, request.params);
    statuses.delete(id, actorOf(request));
    return reply.code(204).send();
  });
}
