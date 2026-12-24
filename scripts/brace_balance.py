#!/usr/bin/env python3
"""Brace/paren balance checker.

Strips string literals (single/double/backtick) + comments (line +
block) from each input file, then counts `{` vs `}` and `(` vs `)`.
A balanced file passes; imbalance is reported with the diff.

Used by the V23-BACKEND verification step (item 6: "Brace balance").

Usage:
    python3 scripts/brace_balance.py FILE1 [FILE2 ...]
"""
import re
import sys


def strip_strings_and_comments(src: str) -> str:
    """Remove string literals + comments from JS/TS source.

    Replaces them with empty placeholders so the brace/paren count
    is unaffected by braces inside strings (e.g. `'{ "key": 1 }'`)
    or comments (e.g. `// function() { ... }`).
    """
    out = []
    i = 0
    n = len(src)
    while i < n:
        c = src[i]
        # Line comment //...
        if c == '/' and i + 1 < n and src[i + 1] == '/':
            while i < n and src[i] != '\n':
                i += 1
            continue
        # Block comment /* ... */
        if c == '/' and i + 1 < n and src[i + 1] == '*':
            i += 2
            while i + 1 < n and not (src[i] == '*' and src[i + 1] == '/'):
                i += 1
            i += 2
            continue
        # String literals '...'
        if c == "'":
            i += 1
            while i < n and src[i] != "'":
                if src[i] == '\\' and i + 1 < n:
                    i += 2
                    continue
                i += 1
            i += 1
            continue
        # String literals "..."
        if c == '"':
            i += 1
            while i < n and src[i] != '"':
                if src[i] == '\\' and i + 1 < n:
                    i += 2
                    continue
                i += 1
            i += 1
            continue
        # Template literals `...` (with ${...} interpolation — we DON'T
        # recurse into the interpolation; we just strip the whole
        # template literal. This means braces inside ${} are missed,
        # which can cause false-positive imbalance. For files that
        # use template literals with ${...} containing braces, the
        # TypeScript parse-check is the authoritative validation.)
        if c == '`':
            i += 1
            while i < n and src[i] != '`':
                if src[i] == '\\' and i + 1 < n:
                    i += 2
                    continue
                i += 1
            i += 1
            continue
        out.append(c)
        i += 1
    return ''.join(out)


def check_balance(filepath: str) -> tuple[int, int, int, int]:
    """Return (open_braces, close_braces, open_parens, close_parens)."""
    with open(filepath, 'r', encoding='utf-8') as f:
        src = f.read()
    stripped = strip_strings_and_comments(src)
    open_b = stripped.count('{')
    close_b = stripped.count('}')
    open_p = stripped.count('(')
    close_p = stripped.count(')')
    return open_b, close_b, open_p, close_p


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: brace_balance.py FILE1 [FILE2 ...]", file=sys.stderr)
        return 2
    fail = 0
    for fp in sys.argv[1:]:
        ob, cb, op, cp = check_balance(fp)
        b_ok = ob == cb
        p_ok = op == cp
        status = 'OK' if (b_ok and p_ok) else 'IMBALANCE'
        print(f"  {fp}: braces={ob}/{cb} parens={op}/{cp}  [{status}]")
        if not (b_ok and p_ok):
            fail = 1
    return fail


if __name__ == '__main__':
    sys.exit(main())
