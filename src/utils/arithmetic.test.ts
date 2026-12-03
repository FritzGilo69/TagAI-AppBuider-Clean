import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMathExpression } from './arithmetic.ts';

test('bounded arithmetic parser handles precedence, parentheses, unary signs and right-associative powers', () => {
  assert.equal(evaluateMathExpression('what is 25 * 14?')?.result, 350);
  assert.equal(evaluateMathExpression('100 / 4 + 7')?.result, 32);
  assert.equal(evaluateMathExpression('2^3^2')?.result, 512);
  assert.equal(evaluateMathExpression('-(2 + 3) * 4')?.result, -20);
  assert.equal(evaluateMathExpression('(12 + 8) * 5')?.result, 100);
  assert.equal(evaluateMathExpression('10 % 3')?.result, 1);
});

test('bounded arithmetic parser rejects malformed, dangerous and unbounded expressions', () => {
  assert.equal(evaluateMathExpression('1 / 0'), null);
  assert.equal(evaluateMathExpression('2 ** 8'), null);
  assert.equal(evaluateMathExpression('1; process.exit()'), null);
  assert.equal(evaluateMathExpression('2^1001'), null);
  assert.equal(evaluateMathExpression('(' + '('.repeat(200) + '1' + ')'.repeat(200)), null);
  assert.equal(evaluateMathExpression('not a math question'), null);
});
