type Value = string | number | boolean;
type Token = { kind: "value" | "operator"; value: Value };

/** Small expression parser. Formula text and field values are never executed as JavaScript. */
export function evaluateFormula(expression: string, resolve: (name: string) => Value): string {
  if (!expression.trim()) return "";
  try {
    if (expression.length > 4096) throw new Error("Expression too long");
    const tokens: Token[] = [];
    let offset = 0;
    while (offset < expression.length) {
      const rest = expression.slice(offset);
      const whitespace = /^\s+/.exec(rest);
      if (whitespace) { offset += whitespace[0].length; continue; }
      const reference = /^\{([^}]+)\}/.exec(rest);
      if (reference) {
        tokens.push({ kind: "value", value: resolve(reference[1].trim()) });
        offset += reference[0].length;
        continue;
      }
      const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i.exec(rest);
      if (number) {
        tokens.push({ kind: "value", value: Number(number[0]) });
        offset += number[0].length;
        continue;
      }
      if (rest[0] === '"' || rest[0] === "'") {
        const quote = rest[0];
        let value = "";
        offset++;
        while (offset < expression.length && expression[offset] !== quote) {
          if (expression[offset] === "\\") {
            offset++;
            const escaped = expression[offset];
            value += escaped === "n" ? "\n" : escaped === "t" ? "\t" : escaped === "r" ? "\r" : escaped;
          } else value += expression[offset];
          offset++;
        }
        if (expression[offset] !== quote) throw new Error("Unclosed string");
        offset++;
        tokens.push({ kind: "value", value });
        continue;
      }
      const operator = /^(===|!==|==|!=|>=|<=|&&|\|\||[+*/%()<>!\-])/.exec(rest);
      if (!operator) throw new Error("Unsupported syntax");
      tokens.push({ kind: "operator", value: operator[0] });
      offset += operator[0].length;
    }
    if (tokens.length > 1024) throw new Error("Expression too complex");
    let index = 0;
    const precedence: Record<string, number> = { "||": 1, "&&": 2, "==": 3, "===": 3, "!=": 3, "!==": 3, ">": 4, ">=": 4, "<": 4, "<=": 4, "+": 5, "-": 5, "*": 6, "/": 6, "%": 6 };
    const parse = (minimum = 0, depth = 0): Value => {
      if (depth > 64) throw new Error("Expression too deep");
      const token = tokens[index++];
      if (!token) throw new Error("Expected value");
      let left: Value;
      if (token.kind === "value") left = token.value;
      else if (token.value === "(") {
        left = parse(0, depth + 1);
        if (tokens[index++]?.value !== ")") throw new Error("Expected closing parenthesis");
      } else if (["+", "-", "!"].includes(String(token.value))) {
        const value = parse(7, depth + 1);
        left = token.value === "!" ? !value : token.value === "-" ? -Number(value) : Number(value);
      } else throw new Error("Expected value");
      while (index < tokens.length) {
        const next = tokens[index];
        const op = String(next.value);
        const rank = next.kind === "operator" ? precedence[op] : undefined;
        if (rank === undefined || rank < minimum) break;
        index++;
        const right = parse(rank + 1, depth + 1);
        switch (op) {
          case "+": left = typeof left === "string" || typeof right === "string" ? String(left) + String(right) : Number(left) + Number(right); break;
          case "-": left = Number(left) - Number(right); break;
          case "*": left = Number(left) * Number(right); break;
          case "/": left = Number(left) / Number(right); break;
          case "%": left = Number(left) % Number(right); break;
          case "==": case "===": left = left === right; break;
          case "!=": case "!==": left = left !== right; break;
          case ">": left = left > right; break;
          case ">=": left = left >= right; break;
          case "<": left = left < right; break;
          case "<=": left = left <= right; break;
          case "&&": left = Boolean(left && right); break;
          case "||": left = Boolean(left || right); break;
        }
      }
      return left;
    };
    const result = parse();
    if (index !== tokens.length || (typeof result === "number" && !Number.isFinite(result))) return "#ERROR";
    return String(result);
  } catch { return "#ERROR"; }
}
