import type { Move } from '@webmotiv/shared';
import { expect, it } from 'vitest';
import { orderRoute, routePlan } from './order-route.ts';

function move(id: number, toStageId: number | null): Move {
  return {
    id,
    toStageId,
    stageValues: {},
    kind: 'forward',
    fromStageId: null,
    actor: null,
    comment: '',
    at: '2026-10-10T00:00:00Z',
  };
}
const main = {
  id: 1,
  parentId: null,
  moves: [move(1, 10), move(2, 20), move(6, 10), move(7, 20), move(10, null)],
};
const split = { id: 2, parentId: 1, moves: [move(3, 10), move(4, 20), move(9, 10)] };
const tail = { id: 3, parentId: 2, moves: [move(8, 30)] };
const parts = [main, split, tail];
it('связывает хвост через выделение с конкретным посещением при одинаковых датах', () => {
  const { segments } = orderRoute(parts, tail);
  expect(segments.map((s) => s.visits.map((m) => m.id))).toEqual([[1, 2], [3, 4], [8]]);
});
it('сохраняет повторные входы, различает точки отделения и объединяет соседние ветви', () => {
  const other = { id: 4, parentId: 1, moves: [move(11, 20)] };
  const extra = { id: 5, parentId: 1, moves: [move(5, 30)] };
  const { segments, children } = orderRoute([...parts, other, extra], main);
  expect(segments[0]?.visits).toEqual(main.moves);
  expect(children.get(2)).toEqual([split, extra]);
  expect(children.has(7)).toBe(false);
  expect(children.get(10)).toEqual([other]);
});
it('не придумывает маршрут для черновика', () => {
  const draft = { ...main, moves: [] };
  expect(orderRoute([draft], draft).segments).toEqual([{ part: draft, visits: [] }]);
});
it('не рисует ветки подряд, завершает план перед повторным входом', () => {
  const a = { id: 1, next: [2], toArchive: false };
  const b = { id: 2, next: [3, 4], toArchive: false };
  const c = { id: 3, next: [1], toArchive: false };
  expect(routePlan([a, b, c], a)).toEqual({ path: [b], exit: b });
  b.next = [3];
  expect(routePlan([a, b, c], a)).toEqual({ path: [b, c], exit: c });
  b.toArchive = true;
  expect(routePlan([a, b, c], a)).toEqual({ path: [b], exit: b });
});
