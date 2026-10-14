import {
  createCurrencyRequestSchema,
  idParamsSchema,
  updateCurrencyRequestSchema,
} from '@webmotiv/shared';
import type { FastifyInstance } from 'fastify';
import type { CurrenciesService } from '../finance/currencies-service.ts';
import { parseInput, parseParams } from '../http/errors.ts';
import { actorOf } from './users-routes.ts';

export function registerCurrenciesRoutes(
  api: FastifyInstance,
  currencies: CurrenciesService,
): void {
  const access = { config: { access: 'templates.manage' as const } };

  // Валюты нужны всем, кто видит финансы заказа и вносит записи.
  api.get('/currencies', { config: { access: 'authenticated' } }, async () => currencies.list());

  api.post('/currencies', access, async (request, reply) => {
    const body = parseInput(createCurrencyRequestSchema, request.body);
    return reply.code(201).send(currencies.create(body, actorOf(request)));
  });

  api.patch('/currencies/:id', access, async (request) => {
    const { id } = parseParams(idParamsSchema, request.params);
    return currencies.update(
      id,
      parseInput(updateCurrencyRequestSchema, request.body),
      actorOf(request),
    );
  });

  api.delete('/currencies/:id', access, async (request, reply) => {
    const { id } = parseParams(idParamsSchema, request.params);
    currencies.delete(id, actorOf(request));
    return reply.code(204).send();
  });
}
