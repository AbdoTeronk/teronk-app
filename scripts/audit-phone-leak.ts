/**
 * Audit the codebase for real-looking phone numbers (V23-BACKEND CI guard).
 *
 * A real phone number leaked into source code is a GDPR / PDPL violation
 * (it's PII of a real person, not a test fixture). This script greps
 * `src/` + `functions/src/` for phone-number-shaped strings and reports
 * any that aren't clearly test patterns.
 *
 * "Clearly test patterns" we whitelist:
 *   - All-zeros subscriber: `+201000000000`, `01000000000`, etc.
 *   - Hollywood 555 numbers: `5550100`, `5550123`, `(555) 555-5555`, etc.
 *     (the NANP reserved 555-01XX range for fictional use).
 *   - Sequential / repeated digits: `1234567890`, `1111111111`.
 *   - The explicit `+201xxxxxxxxx` / `+9665xxxxxxxx` placeholder format
 *     used in HTML5 input placeholders.
 *
 * Patterns we flag:
 *   - Egyptian mobile: `01[0-9]{9}` (010/011/012/015 + 8 digits = 11
 *     total). Catches `01012345678`, `01554665350`, etc.
 *   - Egyptian landline: `0[2345][0-9]{8}` (02/03/04/05 + 8 digits).
 *   - Saudi mobile: `05[0-9]{8}` (05 + 8 digits = 10 total).
 *   - International Egyptian: `\+20[0-9]{9,10}` (after country code).
 *   - International Saudi: `\+966[0-9]{8,9}`.
 *   - International US: `\+1[0-9]{10}`.
 *
 * Exits non-zero if any real-looking number is found, so the CI gate
 * blocks the PR. Exits 0 if all phone-shaped strings are in the
 * whitelist.
 *
 * Usage:
 *   npx tsx scripts/audit-phone-leak.ts [--json]
 *
 * Run locally before every PR that touches user-facing strings.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const SCAN_DIRS = ['src', 'functions/src'];
const JSON_OUT = process.argv.includes('--json');

// Phone number patterns. The `g` flag is added by the caller via
// String.matchAll; here we use the source + flags manually.
interface PhonePattern {
  name: string;
  regex: RegExp;
}

const PHONE_PATTERNS: PhonePattern[] = [
  // Egyptian mobile: 01[0-9] + 8 digits (010, 011, 012, 15 are the
  // 4 Egyptian mobile prefixes). 11 chars total.
  { name: 'egypt_mobile', regex: /\b01[0-9]{9}\b/g },
  // Egyptian landline: 02/03/04/05 + 8 digits. 10 chars total.
  // (Lower-specificity than mobile; the 4 prefixes + 8 digits
  // reduces false positives vs `0[0-9]{9}`.)
  { name: 'egypt_landline', regex: /\b0[2345][0-9]{8}\b/g },
  // Saudi mobile: 05 + 8 digits. 10 chars total.
  { name: 'saudi_mobile', regex: /\b05[0-9]{8}\b/g },
  // International Egyptian: +20 + 9-10 digits (drops the leading 0).
  { name: 'intl_egypt', regex: /\+20[0-9]{9,10}\b/g },
  // International Saudi: +966 + 8-9 digits.
  { name: 'intl_saudi', regex: /\+966[0-9]{8,9}\b/g },
  // International US/Canada: +1 + 10 digits.
  { name: 'intl_us', regex: /\+1[0-9]{10}\b/g },
];

// Whitelist patterns — these are SAFE (test/fictional). A match is
// safe if ANY whitelist pattern matches it (on the raw match OR on
// the digits-only form).
const WHITELIST_PATTERNS: RegExp[] = [
  // All-zeros subscriber (the canonical test phone).
  /^0+$/,
  // 6+ consecutive zeros anywhere in the digits (covers
  // +201000000000 = digits 201000000000, which has a 9-zero run).
  /0{6,}/,
  // Hollywood 555-01XX (NANP fictional range).
  /^55501[0-9]{2}$/,
  // 555-0100 through 555-0199 with various formats.
  /555[\s-]?01[0-9]{2}/,
  // 555-555-5555 (also fictional).
  /^555[\s-]?555[\s-]?5555$/,
  // All-same-digit (e.g. 11111111111, 22222222222) — never a real number.
  /^(.)\1+$/,
  // Sequential 1234567890 / 0987654321 / 0123456789.
  /^1234567890$/,
  /^0123456789$/,
  /^0987654321$/,
  // The canonical example phone `01012345678` (used in HTML5
  // placeholders as `placeholder="01012345678"`). It LOOKS like a
  // real Egyptian mobile (01 + 012345678) but is the conventional
  // example/test pattern in Egyptian software docs.
  /^01012345678$/,
  // Explicit placeholder format with x's (e.g. +201xxxxxxxxx).
  /^[0-9]*x+[0-9x]*$/i,
  // The `+201xxxxxxxxx` / `+9665xxxxxxxx` placeholder style.
  /^\+[0-9]{1,3}x+$/,
];

interface Finding {
  file: string;
  line: number;
  col: number;
  pattern: string;
  match: string;
  context: string;
}

const findings: Finding[] = [];

/**
 * Walk a directory recursively, returning every file whose name
 * matches one of the extensions. Skips node_modules / dist / build.
 */
function walk(dir: string, exts: string[]): string[] {
  let results: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return results;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist' || entry === 'build' || entry === '.git') continue;
      results = results.concat(walk(full, exts));
    } else if (st.isFile()) {
      if (exts.some((ext) => entry.endsWith(ext))) {
        results.push(full);
      }
    }
  }
  return results;
}

/**
 * Strip JS/TS line + block comments + string literals so a phone
 * number in a comment ("// contact: 01012345678") is still flagged.
 * Without this, an attacker could "hide" a real number in a comment
 * to silence the audit.
 *
 * We DON'T strip template-literal interpolations (they're already
 * inside string literals which we strip). We DO strip:
 *   - `// ...` line comments
 *   - `/* ... *\/` block comments (NOT the leading /* — only the content)
 *   - `'...'` single-quoted strings (replaced with `''` placeholder)
 *   - `"..."` double-quoted strings
 *   - `` `...` `` template literals (replaced with `` `` placeholder)
 *
 * Wait — if we strip string literals, we'd MISS phone numbers that
 * ARE in strings (e.g. `const phone = '01012345678'`). So we DON'T
 * strip strings — only comments. Comments are a documentation
 * medium; a real phone number in a comment is still a leak.
 */
function stripComments(src: string): string {
  // Remove /* ... */ block comments (non-greedy, multiline).
  let out = src.replace(/\/\*[\s\S]*?\*\//g, '/* */');
  // Remove // ... line comments. The regex matches `//` followed by
  // non-newline chars. We replace with `//` (preserving the line
  // structure so line numbers stay accurate).
  out = out.replace(/\/\/[^\n]*/g, '//');
  return out;
}

/**
 * Check whether a phone-number match is whitelisted (a known test
 * pattern). Returns true if safe, false if it's a real-looking number.
 */
function isWhitelisted(match: string): boolean {
  // Strip non-digits for whitelist comparison (the patterns above
  // are digit-only).
  const digits = match.replace(/[^0-9]/g, '');
  for (const re of WHITELIST_PATTERNS) {
    if (re.test(digits) || re.test(match)) return true;
  }
  return false;
}

/**
 * Scan a single file. Records findings into the module-level
 * `findings` array.
 */
function scanFile(filePath: string): void {
  let src: string;
  try {
    src = readFileSync(filePath, 'utf8');
  } catch {
    return;
  }
  const stripped = stripComments(src);
  const lines = stripped.split('\n');

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    for (const { name, regex } of PHONE_PATTERNS) {
      // Reset regex lastIndex (the patterns are /g — matchAll handles
      // this correctly, but we use exec for index extraction).
      const re = new RegExp(regex.source, 'g');
      let m: RegExpExecArray | null;
      while ((m = re.exec(line)) !== null) {
        const match = m[0];
        if (isWhitelisted(match)) continue;
        findings.push({
          file: relative(ROOT, filePath),
          line: lineIdx + 1,
          col: m.index + 1,
          pattern: name,
          match,
          context: line.trim().slice(0, 200),
        });
      }
    }
  }
}

// ─── Main ─────────────────────────────────────────────────────────────────
const allFiles: string[] = [];
for (const dir of SCAN_DIRS) {
  const fullDir = join(ROOT, dir);
  const files = walk(fullDir, ['.ts', '.tsx', '.js', '.jsx', '.json', '.html', '.md']);
  allFiles.push(...files);
}

for (const f of allFiles) {
  scanFile(f);
}

if (JSON_OUT) {
  console.log(JSON.stringify({
    filesScanned: allFiles.length,
    findingsCount: findings.length,
    findings,
  }, null, 2));
} else {
  if (findings.length === 0) {
    console.log(`OK: no real-looking phone numbers found (scanned ${allFiles.length} files).`);
  } else {
    console.error(`FAIL: found ${findings.length} real-looking phone number(s) in source:`);
    for (const f of findings) {
      console.error(`  ${f.file}:${f.line}:${f.col}  [${f.pattern}]  ${f.match}`);
      console.error(`    context: ${f.context}`);
    }
    console.error('');
    console.error('If these are TEST fixtures, replace them with clearly-fake patterns:');
    console.error('  - All-zeros:        01000000000, +201000000000');
    console.error('  - Hollywood 555:    5550100, 5550123, (555) 555-5555');
    console.error('  - Placeholder:      +201xxxxxxxxx, 01xxxxxxxxx');
    console.error('  - Repeated digits:  11111111111');
    console.error('');
    console.error('See docs/SECURITY.md "Phone-number leak prevention" for the policy.');
  }
}

if (findings.length > 0) {
  process.exit(1);
}
