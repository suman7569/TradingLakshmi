import * as axe from 'axe-core';
import { expect } from 'vitest';

export async function expectAxePass(target: Element, screenName: string): Promise<void> {
  const result = await axe.run(target);
  expect(
    result.violations.map(({ id, impact, help }) => ({ id, impact, help })),
    `axe violations on ${screenName}`,
  ).toEqual([]);
}
