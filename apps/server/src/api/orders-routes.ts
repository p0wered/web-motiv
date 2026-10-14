import {
  cancelOrderRequestSchema,
  createCommentRequestSchema,
  createFinanceEntryRequestSchema,
  createOrderRequestSchema,
  createSubOrderRequestSchema,
  FILE_SIZE_LIMIT,
  forwardRequestSchema,
  idParamsSchema,
  ordersQuerySchema,
  orderVersionRequestSchema,
  returnRequestSchema,
  saveStageRequestSchema,
  setStatusRequestSchema,
  subOrderStageParamsSchema,
  subOrderVersionRequestSchema,
  updateFinanceEntryRequestSchema,
  updateOrderRequestSchema,
} from '@webmotiv/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../auth/access.ts';
import { HttpError, parseInput, parseParams } from '../http/errors.ts';
import type { FinanceService } from '../finance/finance-service.ts';
import type { FilesService, UploadTarget } from '../orders/files-service.ts';
import type { OrdersService, Viewer } from '../orders/orders-service.ts';

export const viewerOf = (request: FastifyRequest): Viewer => {
  const auth = requireAuth(request);
  return {
    id: auth.user.id,
    ip: request.ip,
    permissions: auth.permissions,
    roleIds: auth.roles.map((role) => role.id),
  };
};

const fileParamsSchema = z.strictObject({ fileId: z.uuid() });
const uploadParamsSchema = z.strictObject({
  id: z.coerce.number().int().positive(),
  stageId: z.coerce.number().int().positive(),
  fieldId: z.uuid(),
});
const downloadQuerySchema = z.strictObject({ inline: z.enum(['1']).optional() });
/** Версия в строке запроса: у DELETE тела нет. */
const versionQuerySchema = z.strictObject({ version: z.coerce.number().int().nonnegative() });

/** Имя файла в заголовке: ASCII-заглушка для старых клиентов и точное имя в UTF-8. */
export function contentDisposition(kind: 'inline' | 'attachment', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  // RFC 5987: encodeURIComponent оставляет ' ( ) * как есть, а в filename* они недопустимы.
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export function registerOrdersRoutes(
  api: FastifyInstance,
  orders: OrdersService,
  files: FilesService,
  finance: FinanceService,
): void {
  // Видимость и исполнитель этапа проверяются внутри: маршрут открыт любому вошедшему.
  const anyone = { config: { access: 'authenticated' as const } };

  api.get('/orders', anyone, async (request) =>
    orders.list(parseParams(ordersQuerySchema, request.query), viewerOf(request)),
  );

  // Названия этапов библиотеки – для фильтра «этап» в списке; сама библиотека – у настройщиков.
  api.get('/orders/stage-options', anyone, async () => orders.stageOptions());

  api.get('/orders/tasks/count', anyone, async (request) => ({
    count: orders.taskCount(viewerOf(request)),
  }));

  api.post('/orders', { config: { access: 'orders.create' } }, async (request, reply) => {
    const body = parseInput(createOrderRequestSchema, request.body);
    return reply.code(201).send(orders.create(body, viewerOf(request)));
  });

  api.get('/orders/:id', anyone, async (request) => {
    const { id } = parseParams(idParamsSchema, request.params);
    return orders.get(id, viewerOf(request));
  });

  api.patch('/orders/:id', anyone, async (request) => {
    const { id } = parseParams(idParamsSchema, request.params);
    return orders.update(id, parseInput(updateOrderRequestSchema, request.body), viewerOf(request));
  });

  // Черновик запускает и удаляет только автор – других черновик не видит.
  api.post('/orders/:id/start', anyone, async (request) => {
    const { id } = parseParams(idParamsSchema, request.params);
    const { version } = parseInput(orderVersionRequestSchema, request.body);
    return orders.start(id, version, viewerOf(request));
  });

  api.delete('/orders/:id', anyone, async (request, reply) => {
    const { id } = parseParams(idParamsSchema, request.params);
    const { version } = parseParams(versionQuerySchema, request.query);
    orders.deleteDraft(id, version, viewerOf(request));
    return reply.code(204).send();
  });

  api.post('/orders/:id/cancel', { config: { access: 'orders.manage' } }, async (request) => {
    const { id } = parseParams(idParamsSchema, request.params);
    return orders.cancel(id, parseInput(cancelOrderRequestSchema, request.body), viewerOf(request));
  });

  api.post('/orders/:id/sub-orders', anyone, async (request, reply) => {
    const { id } = parseParams(idParamsSchema, request.params);
    const body = parseInput(createSubOrderRequestSchema, request.body);
    return reply.code(201).send(orders.createSubOrder(id, body, viewerOf(request)));
  });

  api.put('/sub-orders/:id/stages/:stageId', anyone, async (request) => {
    const { id, stageId } = parseParams(subOrderStageParamsSchema, request.params);
    const body = parseInput(saveStageRequestSchema, request.body);
    return orders.saveStage(id, stageId, body, viewerOf(request));
  });

  api.post('/sub-orders/:id/forward', anyone, async (request) => {
    const { id } = parseParams(idParamsSchema, request.params);
    return orders.forward(id, parseInput(forwardRequestSchema, request.body), viewerOf(request));
  });

  api.post('/sub-orders/:id/return', anyone, async (request) => {
    const { id } = parseParams(idParamsSchema, request.params);
    return orders.returnBack(id, parseInput(returnRequestSchema, request.body), viewerOf(request));
  });

  api.post(
    '/sub-orders/:id/unarchive',
    { config: { access: 'orders.unarchive' } },
    async (request) => {
      const { id } = parseParams(idParamsSchema, request.params);
      const { version } = parseInput(subOrderVersionRequestSchema, request.body);
      return orders.unarchive(id, version, viewerOf(request));
    },
  );

  api.put('/sub-orders/:id/status', anyone, async (request) => {
    const { id } = parseParams(idParamsSchema, request.params);
    return orders.setStatus(
      id,
      parseInput(setStatusRequestSchema, request.body),
      viewerOf(request),
    );
  });

  /** Файл из multipart-запроса – в нужное место; ответ – свежий заказ. */
  const receive = async (request: FastifyRequest, reply: FastifyReply, target: UploadTarget) => {
    if (!request.isMultipart()) throw new HttpError(415, 'Ожидается файл.');
    const data = await request.file({ limits: { fileSize: FILE_SIZE_LIMIT, files: 1 } });
    if (!data) throw new HttpError(422, 'Файл не выбран.');
    const viewer = viewerOf(request);
    const orderId = await files.upload(
      {
        target,
        fileName: data.filename,
        stream: data.file,
        truncated: () => data.file.truncated,
      },
      viewer,
    );
    return reply.code(201).send(orders.get(orderId, viewer));
  };

  api.post(
    '/sub-orders/:id/stages/:stageId/fields/:fieldId/files',
    anyone,
    async (request, reply) => {
      const { id, stageId, fieldId } = parseParams(uploadParamsSchema, request.params);
      return receive(request, reply, { kind: 'field', subOrderId: id, stageId, fieldId });
    },
  );

  // Новая версия документа: подзаказа – тому, кто с ним сейчас работает; вложения – по праву.
  api.post('/files/:fileId/versions', anyone, async (request, reply) => {
    const { fileId } = parseParams(fileParamsSchema, request.params);
    return receive(request, reply, { kind: 'version', fileId });
  });

  // Финансы: видят все, кто видит заказ; вносят и правят – с правом, при любом этапе.
  const financeAccess = { config: { access: 'finance.edit' as const } };

  api.post('/orders/:id/finance', financeAccess, async (request, reply) => {
    const { id } = parseParams(idParamsSchema, request.params);
    const viewer = viewerOf(request);
    const body = parseInput(createFinanceEntryRequestSchema, request.body);
    return reply.code(201).send(orders.get(finance.create(id, body, viewer), viewer));
  });

  api.put('/finance/:id', financeAccess, async (request) => {
    const { id } = parseParams(idParamsSchema, request.params);
    const viewer = viewerOf(request);
    const body = parseInput(updateFinanceEntryRequestSchema, request.body);
    return orders.get(finance.update(id, body, viewer), viewer);
  });

  api.delete('/finance/:id', financeAccess, async (request) => {
    const { id } = parseParams(idParamsSchema, request.params);
    const viewer = viewerOf(request);
    return orders.get(await finance.delete(id, viewer), viewer);
  });

  api.post('/finance/:id/files', financeAccess, async (request, reply) => {
    const { id } = parseParams(idParamsSchema, request.params);
    return receive(request, reply, { kind: 'finance', entryId: id });
  });

  api.post('/orders/:id/comments', anyone, async (request, reply) => {
    const { id } = parseParams(idParamsSchema, request.params);
    const body = parseInput(createCommentRequestSchema, request.body);
    return reply.code(201).send(orders.addComment(id, body, viewerOf(request)));
  });

  api.delete('/files/:fileId', anyone, async (request) => {
    const { fileId } = parseParams(fileParamsSchema, request.params);
    const viewer = viewerOf(request);
    const orderId = await files.delete(fileId, viewer);
    return orders.get(orderId, viewer);
  });

  api.get('/files/:fileId', anyone, async (request, reply) => {
    const { fileId } = parseParams(fileParamsSchema, request.params);
    const { inline } = parseParams(downloadQuerySchema, request.query);
    const file = await files.download(fileId, inline === '1', viewerOf(request));
    reply
      .header('content-type', file.mime)
      .header('content-length', String(file.size))
      .header(
        'content-disposition',
        contentDisposition(file.inline ? 'inline' : 'attachment', file.name),
      )
      .header('cache-control', 'private, no-store');
    if (file.inline) {
      // Показ во фрейме на своей странице; сам документ ничего не грузит и не выполняет.
      reply
        .header(
          'content-security-policy',
          "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'",
        )
        .header('x-frame-options', 'SAMEORIGIN');
    }
    return reply.send(files.open(file.path));
  });
}
