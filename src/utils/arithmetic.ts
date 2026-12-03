/** Bounded recursive-descent arithmetic parser; never evaluates source code. */
export function evaluateMathExpression(query: string): { expression: string; result: number } | null {
  const clean = query.trim().replace(/^what\s+is\s+/i, '').replace(/^calculate\s+/i, '').replace(/\?+$/, '').trim();
  if (!clean || clean.length > 256 || !/[\d]/.test(clean) || !/[+\-*/^%]/.test(clean)) return null;

  let index = 0;
  let operations = 0;
  const skipWhitespace = () => { while (/\s/.test(clean[index] || '') && index < clean.length) index += 1; };
  const countOperation = () => { operations += 1; if (operations > 128) throw new Error('Expression too complex'); };

  const parseExpression = (): number => {
    let value = parseTerm();
    while (true) {
      skipWhitespace();
      const operator = clean[index];
      if (operator !== '+' && operator !== '-') break;
      index += 1; countOperation();
      const right = parseTerm();
      value = operator === '+' ? value + right : value - right;
      if (!Number.isFinite(value)) throw new Error('Non-finite result');
    }
    return value;
  };

  const parseTerm = (): number => {
    let value = parseUnary();
    while (true) {
      skipWhitespace();
      const operator = clean[index];
      if (operator !== '*' && operator !== '/' && operator !== '%') break;
      index += 1; countOperation();
      const right = parseUnary();
      if ((operator === '/' || operator === '%') && right === 0) throw new Error('Division by zero');
      value = operator === '*' ? value * right : operator === '/' ? value / right : value % right;
      if (!Number.isFinite(value)) throw new Error('Non-finite result');
    }
    return value;
  };

  const parseUnary = (): number => {
    skipWhitespace();
    if (clean[index] === '+' || clean[index] === '-') {
      const operator = clean[index++]; countOperation();
      const value = parseUnary();
      return operator === '-' ? -value : value;
    }
    return parsePower();
  };

  const parsePower = (): number => {
    let value = parsePrimary();
    skipWhitespace();
    if (clean[index] === '^') {
      index += 1; countOperation();
      const exponent = parseUnary();
      if (Math.abs(exponent) > 1000) throw new Error('Exponent too large');
      value = value ** exponent;
      if (!Number.isFinite(value)) throw new Error('Non-finite result');
    }
    return value;
  };

  const parsePrimary = (): number => {
    skipWhitespace();
    if (clean[index] === '(') {
      index += 1;
      const value = parseExpression();
      skipWhitespace();
      if (clean[index] !== ')') throw new Error('Missing closing parenthesis');
      index += 1;
      return value;
    }
    const match = clean.slice(index).match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/);
    if (!match) throw new Error('Expected number');
    index += match[0].length;
    const value = Number(match[0]);
    if (!Number.isFinite(value)) throw new Error('Invalid number');
    return value;
  };

  try {
    const result = parseExpression();
    skipWhitespace();
    if (index !== clean.length || !Number.isFinite(result)) return null;
    return { expression: clean, result };
  } catch {
    return null;
  }
}
