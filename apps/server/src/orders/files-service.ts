// Документы заказа (PLAN.md §7.4, REWORK.md §4.7): файлы полей этапов подзаказа с версиями и
// вложения финансовых записей. Белый список форматов, тип – по сигнатуре содержимого, загрузка
// потоком во временный файл и атомарный перенос, на диске – UUID вместо имени.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { rename, rm, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  ALLOWED_FILE_TYPES,
  type AllowedFileType,
  FILE_SIZE_LIMIT,
  fileExtension,
  FILES_PER_FIELD_LIMIT,
  VERSIONS_PER_DOCUMENT_LIMIT,
} from '@webmotiv/shared';
import { count, eq, max } from 'drizzle-orm';
import type { AppDb, Tx } from '../db/db.ts';
import { financeEntries, files } from '../db/schema.ts';
import { recordEvent } from '../events/event-log.ts';
import { HttpError, notFound } from '../http/errors.ts';
import type { DataPaths } from '../paths.ts';
import {
  assertCanAct,
  canAct,
  documentCounts,
  type OrdersService,
  type Viewer,
} from './orders-service.ts';

const SIGNATURES: Record<AllowedFileType['signature'], number[]> = {
  pdf: [0x25, 0x50, 0x44, 0x46, 0x2d], // %PDF-
  zip: [0x50, 0x4b, 0x03, 0x04], // PK.. – docx, xlsx
  ole: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], // doc, xls
  jpeg: [0xff, 0xd8, 0xff],
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
};

export function matchesSignature(head: Buffer, type: AllowedFileType): boolean {
  const signature = SIGNATURES[type.signature];
  return head.length >= signature.length && signature.every((byte, index) => head[index] === byte);
}

/** Имя файла без пути и управляющих символов – только для показа и Content-Disposition. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return clean.slice(-200) || 'файл';
}

/** Куда файл: в поле этапа подзаказа, новой версией документа, вложением финансовой записи. */
export type UploadTarget =
  | { kind: 'field'; subOrderId: number; stageId: number; fieldId: string }
  | { kind: 'version'; fileId: string }
  | { kind: 'finance'; entryId: number };

export interface UploadInput {
  target: UploadTarget;
  fileName: string;
  stream: Readable;
  /** Поток оборвался по лимиту размера (@fastify/multipart). */
  truncated: () => boolean;
}

export interface DownloadInfo {
  path: string;
  name: string;
  mime: string;
  size: number;
  inline: boolean;
}

type FileRow = typeof files.$inferSelect;

/** Новая строка файла без того, что известно только после записи на диск, и подписи для журнала. */
type Placement = Pick<
  FileRow,
  | 'orderId'
  | 'documentId'
  | 'version'
  | 'subOrderId'
  | 'orderStageId'
  | 'fieldId'
  | 'financeEntryId'
> & { number: string; subOrder: string | null; stage: string | null };

/**
 * Сколько места должно остаться на диске данных после загрузки: на нём же база, её журнал и
 * резервные копии – если диск заполнить документами, перестанет работать всё.
 */
export const MIN_FREE_DISK_BYTES = 1024 ** 3;

/** Свободное место в каталоге (для непривилегированного процесса). */
async function freeDiskBytes(dir: string): Promise<number> {
  const info = await statfs(dir);
  return info.bavail * info.bsize;
}

export interface FilesServiceOptions {
  freeBytes?: (dir: string) => Promise<number>;
}

export class FilesService {
  private readonly db: AppDb;
  private readonly paths: DataPaths;
  private readonly orders: OrdersService;
  private readonly freeBytes: (dir: string) => Promise<number>;

  constructor(
    db: AppDb,
    paths: DataPaths,
    orders: OrdersService,
    options: FilesServiceOptions = {},
  ) {
    this.db = db;
    this.freeBytes = options.freeBytes ?? freeDiskBytes;
    this.paths = paths;
    this.orders = orders;
  }

  /** Возвращает id заказа – чтобы ответить свежим заказом. */
  async upload(input: UploadInput, viewer: Viewer): Promise<number> {
    const name = cleanFileName(input.fileName);
    const extension = fileExtension(name);
    const type = ALLOWED_FILE_TYPES[extension];
    // Поток нужно дочитать или уничтожить, иначе запрос зависнет.
    const reject = (error: unknown) => {
      input.stream.resume();
      return error;
    };
    if (!type) {
      throw reject(
        new HttpError(
          422,
          'Такой формат не принимается: нужен PDF, DOC, DOCX, XLS, XLSX, JPG или PNG.',
        ),
      );
    }
    const id = randomUUID();
    try {
      // Первая проверка – до приёма файла, чтобы не качать 25 МБ зря. Окончательная – в
      // транзакции записи: за время загрузки параллельный запрос мог занять место или версию.
      this.place(input.target, id, viewer, this.db);
      if ((await this.freeBytes(this.paths.filesDir)) < MIN_FREE_DISK_BYTES + FILE_SIZE_LIMIT) {
        throw new HttpError(507, 'На сервере заканчивается место. Сообщите администратору.');
      }
    } catch (error) {
      throw reject(error);
    }

    const tmpPath = path.join(this.paths.tmpDir, `${id}.upload`);
    const finalPath = path.join(this.paths.filesDir, id);
    const hash = createHash('sha256');
    let size = 0;
    let head = Buffer.alloc(0);
    try {
      await pipeline(
        input.stream,
        async function* (source: AsyncIterable<Buffer>) {
          for await (const chunk of source) {
            size += chunk.length;
            if (head.length < 16) head = Buffer.concat([head, chunk]).subarray(0, 16);
            hash.update(chunk);
            yield chunk;
          }
        },
        createWriteStream(tmpPath, { flags: 'wx', mode: 0o600 }),
      );
      if (input.truncated()) {
        throw new HttpError(413, `Файл больше ${FILE_SIZE_LIMIT / 1024 / 1024} МБ.`);
      }
      if (size === 0) throw new HttpError(422, 'Файл пустой.');
      if (!matchesSignature(head, type)) {
        throw new HttpError(422, `Содержимое файла не похоже на ${extension.toUpperCase()}.`);
      }
      await rename(tmpPath, finalPath);
    } catch (error) {
      await rm(tmpPath, { force: true });
      throw error;
    }

    let orderId: number;
    try {
      orderId = this.db.transaction((tx) =>
        this.record(tx, input.target, id, viewer, {
          name,
          mime: type.mime,
          size,
          sha256: hash.digest('hex'),
        }),
      );
    } catch (error) {
      // Без строки в базе файл никто не найдёт и не удалит – убираем сразу.
      await rm(finalPath, { force: true });
      throw error;
    }
    return orderId;
  }

  /** Строка файла и событие – в транзакции, с окончательной проверкой места в поле и версии. */
  private record(
    tx: Tx,
    target: UploadTarget,
    id: string,
    viewer: Viewer,
    file: { name: string; mime: string; size: number; sha256: string },
  ): number {
    const { name } = file;
    const { number, subOrder, stage, ...row } = this.place(target, id, viewer, tx);
    tx.insert(files)
      .values({
        id,
        ...row,
        originalName: name,
        mime: file.mime,
        size: file.size,
        sha256: file.sha256,
        uploadedBy: viewer.id,
        uploadedAt: new Date(),
      })
      .run();
    const { order } = this.orders.load(tx, row.orderId, viewer);
    this.orders.touchOrder(tx, order);
    recordEvent(tx, {
      actorId: viewer.id,
      action: 'order.file_uploaded',
      entityType: 'file',
      entityId: id,
      orderId: row.orderId,
      ip: viewer.ip,
      payload: {
        number,
        ...(subOrder ? { subOrder } : {}),
        ...(stage ? { stage } : {}),
        ...(row.financeEntryId !== null ? { finance: true } : {}),
        name,
        version: row.version,
      },
    });
    return row.orderId;
  }

  /** Удалить: документ поля (все версии) – пока подзаказ на этом этапе; вложение – по праву. */
  async delete(fileId: string, viewer: Viewer): Promise<number> {
    const file = this.load(fileId, viewer);
    const { order } = file;
    if (file.row.financeEntryId !== null) {
      this.assertFinanceEdit(viewer);
    } else {
      if (!file.sub || !file.stage) throw notFound('Файл не найден');
      assertCanAct(viewer, order, file.sub, file.stage);
    }
    const versions = this.db
      .select()
      .from(files)
      .where(eq(files.documentId, file.row.documentId))
      .all();
    this.db.transaction((tx) => {
      tx.delete(files).where(eq(files.documentId, file.row.documentId)).run();
      this.orders.touchOrder(tx, order);
      recordEvent(tx, {
        actorId: viewer.id,
        action: 'order.file_deleted',
        entityType: 'file',
        entityId: file.row.documentId,
        orderId: order.id,
        ip: viewer.ip,
        payload: {
          number: order.number,
          ...(file.sub ? { subOrder: `${order.number}${file.sub.suffix}` } : {}),
          ...(file.stage ? { stage: file.stage.name } : { finance: true }),
          name: file.row.originalName,
          versions: versions.length,
        },
      });
    });
    for (const version of versions) {
      await rm(path.join(this.paths.filesDir, version.id), { force: true });
    }
    return order.id;
  }

  /** Удалить все файлы финансовой записи – вместе с ней (в её транзакции). */
  filesOfEntry(entryId: number): string[] {
    return this.db
      .select({ id: files.id })
      .from(files)
      .where(eq(files.financeEntryId, entryId))
      .all()
      .map((row) => row.id);
  }

  async removeFromDisk(ids: string[]): Promise<void> {
    for (const id of ids) await rm(path.join(this.paths.filesDir, id), { force: true });
  }

  /** Файл для отдачи: только тому, кто видит заказ. Каждое скачивание – в журнал. */
  async download(fileId: string, inline: boolean, viewer: Viewer): Promise<DownloadInfo> {
    const { row: file, order, sub, stage } = this.load(fileId, viewer);
    const type = ALLOWED_FILE_TYPES[fileExtension(file.originalName)];
    const filePath = path.join(this.paths.filesDir, file.id);
    const info = await stat(filePath).catch(() => null);
    if (!info) throw notFound('Файл не найден на диске');
    recordEvent(this.db, {
      actorId: viewer.id,
      action: 'order.file_downloaded',
      entityType: 'file',
      entityId: file.id,
      orderId: order.id,
      ip: viewer.ip,
      payload: {
        number: order.number,
        ...(sub ? { subOrder: `${order.number}${sub.suffix}` } : {}),
        ...(stage ? { stage: stage.name } : {}),
        name: file.originalName,
        version: file.version,
        inline,
      },
    });
    return {
      path: filePath,
      name: file.originalName,
      mime: type?.mime ?? 'application/octet-stream',
      size: info.size,
      // Показать в браузере – только PDF и картинки; остальное всегда скачивается.
      inline: inline && Boolean(type?.inline),
    };
  }

  open(filePath: string): Readable {
    return createReadStream(filePath);
  }

  /** Файл с заказом (и подзаказом, этапом) – если сотрудник видит заказ; иначе 404. */
  private load(fileId: string, viewer: Viewer, db: AppDb | Tx = this.db) {
    const row = db.select().from(files).where(eq(files.id, fileId)).get();
    if (!row) throw notFound('Файл не найден');
    try {
      if (row.subOrderId === null) {
        const { order } = this.orders.load(db, row.orderId, viewer);
        return { row, order, sub: null, stage: null };
      }
      const { order, sub, stages } = this.orders.loadSub(db, row.subOrderId, viewer);
      const stage = stages.find((item) => item.id === row.orderStageId) ?? null;
      return { row, order, sub, stage, stages };
    } catch (error) {
      if (error instanceof HttpError && error.statusCode === 404) throw notFound('Файл не найден');
      throw error;
    }
  }

  private assertFinanceEdit(viewer: Viewer): void {
    if (!viewer.permissions.has('finance.edit')) {
      throw new HttpError(403, 'Оплаты и отгрузки вносит сотрудник с правом на финансы.');
    }
  }

  /** Где окажется новый файл и можно ли его туда положить. */
  private place(target: UploadTarget, id: string, viewer: Viewer, db: AppDb | Tx): Placement {
    switch (target.kind) {
      case 'field': {
        const { order, sub, stages } = this.orders.loadSub(db, target.subOrderId, viewer);
        const stage = stages.find((row) => row.id === target.stageId);
        if (!stage) throw notFound('Этап не найден');
        assertCanAct(viewer, order, sub, stage);
        const field = stage.fields.find((item) => item.id === target.fieldId);
        if (!field || field.type !== 'file') throw notFound('В этапе нет такого поля для файлов');
        const existing = documentCounts(db, sub.id, stage.id).get(field.id) ?? 0;
        if (!field.multiple && existing >= 1) {
          throw new HttpError(
            409,
            'В это поле – один файл. Загрузите новую версию или удалите прежний.',
          );
        }
        if (existing >= FILES_PER_FIELD_LIMIT) {
          throw new HttpError(409, `Не больше ${FILES_PER_FIELD_LIMIT} файлов в поле.`);
        }
        return {
          orderId: order.id,
          documentId: id,
          version: 1,
          subOrderId: sub.id,
          orderStageId: stage.id,
          fieldId: field.id,
          financeEntryId: null,
          number: order.number,
          subOrder: `${order.number}${sub.suffix}`,
          stage: stage.name,
        };
      }
      case 'version': {
        const file = this.load(target.fileId, viewer, db);
        if (file.row.financeEntryId !== null) {
          this.assertFinanceEdit(viewer);
        } else {
          // Документы подзаказа правит тот, кто сейчас работает с ним, – любой его документ.
          const current = file.stages?.find((stage) => stage.id === file.sub?.currentStageId);
          if (!file.sub || !canAct(viewer, file.order, file.sub, current)) {
            throw new HttpError(
              403,
              'Новую версию загружает тот, кто сейчас работает с подзаказом, или ответственный.',
            );
          }
        }
        const versions =
          db
            .select({ n: count() })
            .from(files)
            .where(eq(files.documentId, file.row.documentId))
            .get()?.n ?? 0;
        if (versions >= VERSIONS_PER_DOCUMENT_LIMIT) {
          throw new HttpError(
            409,
            `Не больше ${VERSIONS_PER_DOCUMENT_LIMIT} версий документа. Удалите документ и загрузите заново.`,
          );
        }
        const last =
          db
            .select({ version: max(files.version) })
            .from(files)
            .where(eq(files.documentId, file.row.documentId))
            .get()?.version ?? 0;
        return {
          orderId: file.order.id,
          documentId: file.row.documentId,
          version: last + 1,
          subOrderId: file.row.subOrderId,
          orderStageId: file.row.orderStageId,
          fieldId: file.row.fieldId,
          financeEntryId: file.row.financeEntryId,
          number: file.order.number,
          subOrder: file.sub ? `${file.order.number}${file.sub.suffix}` : null,
          stage: file.stage?.name ?? null,
        };
      }
      case 'finance': {
        const entry = db
          .select()
          .from(financeEntries)
          .where(eq(financeEntries.id, target.entryId))
          .get();
        if (!entry) throw notFound('Запись не найдена');
        let order;
        try {
          order = this.orders.load(db, entry.orderId, viewer).order;
        } catch {
          throw notFound('Запись не найдена');
        }
        this.assertFinanceEdit(viewer);
        const documents = new Set(
          db
            .select({ documentId: files.documentId })
            .from(files)
            .where(eq(files.financeEntryId, entry.id))
            .all()
            .map((row) => row.documentId),
        );
        if (documents.size >= FILES_PER_FIELD_LIMIT) {
          throw new HttpError(409, `Не больше ${FILES_PER_FIELD_LIMIT} файлов у записи.`);
        }
        return {
          orderId: order.id,
          documentId: id,
          version: 1,
          subOrderId: null,
          orderStageId: null,
          fieldId: null,
          financeEntryId: entry.id,
          number: order.number,
          subOrder: null,
          stage: null,
        };
      }
    }
  }
}
