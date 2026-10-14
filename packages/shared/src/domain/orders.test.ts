import { describe, expect, it } from 'vitest';
import { previousStage, routeStack, tailSuffix } from './orders.ts';

describe('путь подзаказа', () => {
  it('вперёд кладёт этап, возврат снимает; «Вернуть» – на предыдущий', () => {
    const moves = [
      { kind: 'start', fromStageId: null, toStageId: 1 },
      { kind: 'forward', fromStageId: 1, toStageId: 2 },
      { kind: 'forward', fromStageId: 2, toStageId: 3 },
      { kind: 'return', fromStageId: 3, toStageId: 2 },
    ] as const;
    expect(routeStack(moves)).toEqual([1, 2]);
    expect(previousStage(moves)).toBe(1);
    expect(previousStage(moves.slice(0, 1))).toBeNull();
  });

  it('в архив – как шаг вперёд; из архива – туда, откуда ушёл', () => {
    const moves = [
      { kind: 'start', fromStageId: null, toStageId: 4 },
      { kind: 'forward', fromStageId: 4, toStageId: 5 },
      { kind: 'cancel', fromStageId: 5, toStageId: null },
    ] as const;
    expect(routeStack(moves)).toEqual([4, 5, null]);
    expect(previousStage(moves)).toBe(5);
    expect(routeStack([...moves, { kind: 'unarchive', fromStageId: null, toStageId: 5 }])).toEqual([
      4, 5,
    ]);
  });

  it('хвосты: к суффиксу родителя – дефис и две цифры', () => {
    expect(tailSuffix('', 1)).toBe('-01');
    expect(tailSuffix('R', 12)).toBe('R-12');
  });
});
