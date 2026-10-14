import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { asc } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { openDb } from '../db/db.ts';
import { events, files, orders, subOrderMoves, subOrders, users } from '../db/schema.ts';
import { dataPaths, ensureDataDirs } from '../paths.ts';
import { testHasher } from '../test-support/test-app.ts';
import { seedDemo, SeedError } from './seed-demo.ts';

function emptyData() {
  const paths = dataPaths(mkdtempSync(path.join(tmpdir(), 'webmotiv-seed-')));
  ensureDataDirs(paths);
  return { db: openDb(paths.db), paths };
}

describe('seed-demo', () => {
  it('заполняет пустую базу: сотрудники, заказы на разных этапах, файлы, история по порядку', async () => {
    const { db, paths } = emptyData();
    const now = new Date('2026-10-07T15:00:00');
    const result = await seedDemo(db, testHasher(), paths, { now });

    expect(result.users.map((user) => user.login)).toEqual([
      'admin',
      'manager',
      'manager2',
      'buh',
      'zakup',
      'sklad',
    ]);
    expect(db.select().from(users).all()).toHaveLength(6);

    const states = db
      .select({ state: orders.state })
      .from(orders)
      .all()
      .map((row) => row.state);
    expect(states).toHaveLength(result.orders);
    expect(states.filter((state) => state === 'archived')).toHaveLength(3);
    expect(states.filter((state) => state === 'draft')).toHaveLength(1);

    // Есть всё, что стоит показать: выделение, хвост, возврат, отмена.
    const kinds = db.select({ kind: subOrders.kind }).from(subOrders).all();
    expect(kinds.filter((row) => row.kind === 'split')).toHaveLength(1);
    expect(kinds.filter((row) => row.kind === 'tail')).toHaveLength(1);
    const moves = db.select({ kind: subOrderMoves.kind }).from(subOrderMoves).all();
    expect(moves.some((row) => row.kind === 'return')).toBe(true);
    expect(moves.some((row) => row.kind === 'cancel')).toBe(true);

    // Каждый файл на диске и совпадает с записью.
    const fileRows = db.select().from(files).all();
    expect(fileRows.length).toBeGreaterThan(10);
    for (const file of fileRows) {
      const content = readFileSync(path.join(paths.filesDir, file.id));
      expect(createHash('sha256').update(content).digest('hex')).toBe(file.sha256);
    }

    // Журнал – по порядку времени и весь в прошлом, в рабочие часы.
    const times = db
      .select({ at: events.at })
      .from(events)
      .orderBy(asc(events.id))
      .all()
      .map((row) => row.at.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(Math.max(...times)).toBeLessThan(now.getTime());
    // Всё, что создано «вручную», – в будни, в рабочее время.
    for (const at of times.map((time) => new Date(time))) {
      expect(at.getHours()).toBeGreaterThanOrEqual(9);
      expect(at.getHours()).toBeLessThan(18);
      expect([0, 6]).not.toContain(at.getDay());
    }
  });

  it('свои сотрудники остаются; в базу со схемами или заказами демо не добавляется', async () => {
    const { db, paths } = emptyData();
    db.insert(users)
      .values({ login: 'boss', fullName: 'Начальник', passwordHash: 'x', createdAt: new Date() })
      .run();
    await seedDemo(db, testHasher(), paths);
    expect(db.select().from(users).all()).toHaveLength(7);
    await expect(seedDemo(db, testHasher(), paths)).rejects.toBeInstanceOf(SeedError);
  });

  it('не занимает чужие логины', async () => {
    const { db, paths } = emptyData();
    db.insert(users)
      .values({ login: 'Admin', fullName: 'Свой', passwordHash: 'x', createdAt: new Date() })
      .run();
    await expect(seedDemo(db, testHasher(), paths)).rejects.toThrow(/admin/);
  });

  // ДЕМО-TIMEWEB: убрать до релиза вместе с DEMO_PASSWORD.
  it('заданный пароль – у всех демо-сотрудников; слабый не принимается', async () => {
    const { db, paths } = emptyData();
    await expect(
      seedDemo(db, testHasher(), paths, { password: 'admin-demo-2026' }),
    ).rejects.toThrow(/логин/);
    const hasher = testHasher();
    await seedDemo(db, hasher, paths, { password: 'синий трактор едет' });
    for (const user of db.select().from(users).all()) {
      expect(await hasher.verify('синий трактор едет', user.passwordHash)).toBe(true);
    }
  });
});
