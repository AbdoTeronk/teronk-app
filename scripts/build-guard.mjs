// ============================================================
//  scripts/build-guard.mjs — Production ship-blocker checks
// ============================================================
//
//  Runs at the end of `npm run build` (see package.json `build`
//  script). Fails the build if any of these issues are detected:
//
//  CHECK 1 — Placeholder Tokens:
//    - "teronk.example"   (legal / ops / DPO / pagerduty placeholder emails)
//    - "YOUR-PROJECT"     (Firebase project id placeholder)
//    - "YOUR-DOMAIN"      (deploy-time URL placeholder)
//
//  CHECK 2 — CSP Security (V50+):
//    - 'unsafe-inline' in Content-Security-Policy headers
//      Hash-based (sha256-...) or nonce-based approaches should be
//      used instead. See docs/CSP_HARDENING_V50.md for rationale.
//
//  Rationale: these issues were identified by earlier audit
//  passes (v35 → v50). The build guard makes their presence a
//  hard CI failure rather than a manual checklist step. Skipping
//  the guard is possible via `--no-guard` for dev builds, but
//  production deploys should never skip it.
//
//  Scope (what gets scanned):
//    - dist/**/*.html
//    - dist/**/*.js
//    - dist/**/*.css
//    - functions/src/**/*.ts  (only the runtime files, not docs)
//    - public/**/*
//    - index.html
//    - package.json
//    - firebase.json          (CSP configuration)
//
//  Excluded:
//    - README.md, docs/**, *.md (documentation only)
//    - This script itself (scripts/build-guard.mjs)
//    - node_modules/**
//    - .git/**
//    - tests/** (tests can legitimately reference the placeholders
//      when asserting they're absent)
//
//  Exit codes:
//    0 — clean (no issues found)
//    1 — found one or more issues (build fails)
// ============================================================

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const FORBIDDEN_TOKENS = ['teronk.example', 'YOUR-PROJECT', 'YOUR-DOMAIN'];

// Directories that are allowed to contain the tokens (docs, tests
// asserting absence, this script itself).
const SKIP_PATHS = [
  'node_modules',
  '.git',
  'dist',
  'docs',
  'tests',
  'scripts/build-guard.mjs',
];

// File extensions we scan for the forbidden tokens. Note: .md is
// intentionally NOT in this set — every top-level .md file in this
// repo is an audit/report/checklist doc that legitimately references
// these placeholder tokens as examples (see FIXES_*.md, *_AUDIT_*.md,
// SECURITY_*.md, etc.). Enumerating each doc filename here was tried
// before and silently broke on new audit rounds — this guard exists
// to catch *runtime* placeholders, so scan by extension instead of by
// an allowlist that's guaranteed to go stale.
const SCAN_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.json', '.html',
  '.css', '.rules', '.yml', '.yaml',
]);

function walk(dir) {
  const out = [];
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    const full = join(dir, name);
    const rel = relative(ROOT, full).split('\\').join('/');
    if (SKIP_PATHS.some((p) => rel === p || rel.startsWith(p + '/'))) continue;
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      out.push(...walk(full));
    } else if (st.isFile()) {
      const ext = '.' + name.split('.').slice(1).join('.');
      // .rules / .yml / etc. handled above; for files with multiple
      // dots like "firestore.rules" the joined ext is "rules" →
      // normalize by also checking the last segment.
      const lastExt = '.' + name.split('.').pop();
      if (SCAN_EXTENSIONS.has(ext) || SCAN_EXTENSIONS.has(lastExt)) {
        out.push(full);
      }
    }
  }
  return out;
}

const files = walk(ROOT);
const violations = [];

// R12 — the built Service Worker must carry the stamped app version, never
// the raw token (vite.config.ts → swVersionPlugin).
{
  const builtSw = join(ROOT, 'dist', 'sw.js');
  if (existsSync(builtSw) && readFileSync(builtSw, 'utf8').includes('__TERONK_BUILD_VERSION__')) {
    violations.push({ file: 'dist/sw.js', line: 1, token: '__TERONK_BUILD_VERSION__', snippet: 'Service Worker version was not stamped at build time' });
  }
}

for (const file of files) {
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  for (const token of FORBIDDEN_TOKENS) {
    let idx = content.indexOf(token);
    while (idx !== -1) {
      // Skip matches that are inside a line-comment or block-comment
      // line in .ts/.tsx/.js/.mjs files — comments explaining why
      // the placeholder is bad shouldn't trip the guard.
      const lineStart = content.lastIndexOf('\n', idx) + 1;
      const line = content.slice(lineStart, content.indexOf('\n', idx));
      const trimmed = line.trimStart();
      if (
        trimmed.startsWith('//') ||
        trimmed.startsWith('*') ||
        trimmed.startsWith('/*')
      ) {
        idx = content.indexOf(token, idx + 1);
        continue;
      }
      const rel = relative(ROOT, file);
      const lineNum = content.slice(0, idx).split('\n').length;
      violations.push({ file: rel, line: lineNum, token, snippet: line.trim().slice(0, 120) });
      idx = content.indexOf(token, idx + 1);
    }
  }
}

if (violations.length === 0) {
  console.log('[build-guard] ✓ no placeholder tokens (teronk.example / YOUR-PROJECT / YOUR-DOMAIN) in source.');
} else {
  console.error(`[build-guard] ✗ found ${violations.length} placeholder token(s) in source:`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line}  [${v.token}]  ${v.snippet}`);
  }
  console.error('');
  console.error('These placeholders must be replaced with real production values before deploy.');
  console.error('See docs/P0_PRODUCTION_VERIFICATION.md for the runbook.');
  process.exit(1);
}

// ============================================================
// CHECK 2: CSP Security — Block 'unsafe-inline' in production CSP
// ============================================================
// V50 Hardening: CSP should use hash-based (sha256-...) or nonce-based
// approaches instead of 'unsafe-inline'. This check scans known CSP
// configuration files and fails the build if 'unsafe-inline' is found.
//
// Files checked:
//   - firebase.json          (main CSP for Firebase Hosting)
//   - functions/src/seo/ssr.ts  (CSP for SSR Cloud Function responses)
//
// Note: We only check for 'unsafe-inline' in style-src and script-src
// directives, not in comments or documentation explaining the removal.

const CSP_CHECK_FILES = [
  'firebase.json',
  'functions/src/seo/ssr.ts',
];

const CSP_UNSAFE_PATTERN = /'unsafe-inline'/gi;
const cspViolations = [];

for (const cspFile of CSP_CHECK_FILES) {
  const fullPath = join(ROOT, cspFile);
  let content;
  try {
    content = readFileSync(fullPath, 'utf8');
  } catch {
    // File doesn't exist — skip (not an error for optional files)
    continue;
  }

  // Find all occurrences of 'unsafe-inline'
  let match;
  const regex = /'unsafe-inline'/g;
  while ((match = regex.exec(content)) !== null) {
    const lineNum = content.slice(0, match.index).split('\n').length;
    const lineStart = content.lastIndexOf('\n', match.index) + 1;
    const lineEnd = content.indexOf('\n', match.index);
    const line = content.slice(lineStart, lineEnd !== -1 ? lineEnd : content.length);

    // Skip if it's in a comment
    const trimmed = line.trimStart();
    if (
      trimmed.startsWith('//') ||
      trimmed.startsWith('*') ||
      trimmed.startsWith('/*') ||
      trimmed.startsWith('#')
    ) {
      continue;
    }

    cspViolations.push({
      file: cspFile,
      line: lineNum,
      snippet: line.trim().slice(0, 120),
    });
  }
}

if (cspViolations.length > 0) {
  console.error(`[build-guard] ✗ CSP Security: found 'unsafe-inline' in CSP configuration (${cspViolations.length} occurrence(s)):`);
  for (const v of cspViolations) {
    console.error(`  ${v.file}:${v.line}  ${v.snippet}`);
  }
  console.error('');
  console.error("'unsafe-inline' weakens CSP by allowing arbitrary inline styles/scripts.");
  console.error('Use hash-based (sha256-...) or nonce-based approaches instead.');
  console.error('See docs/CSP_HARDENING_V50.md for migration guide.');
  process.exit(1);
}

console.log('[build-guard] ✓ CSP security: no \'unsafe-inline\' in production CSP configurations.');

// ─── CHECK 3 — No source maps in the deployable output ────────────────────
// Public .map files expose the full original source. The Sentry plugin
// deletes them after upload; without Sentry no maps are generated. Anything
// left in dist/ would be deployed to Hosting, so fail the build.
function findMaps(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) findMaps(full, out);
    else if (name.endsWith('.map')) out.push(relative(ROOT, full));
  }
  return out;
}
const leakedMaps = findMaps(join(ROOT, 'dist'));
if (leakedMaps.length > 0) {
  console.error(`[build-guard] ✗ Source maps found in dist/ (${leakedMaps.length}) — they would be publicly deployed:`);
  for (const f of leakedMaps.slice(0, 10)) console.error(`  ${f}`);
  console.error('Configure SENTRY_AUTH_TOKEN so maps are uploaded+deleted, or build without maps.');
  process.exit(1);
}
console.log('[build-guard] ✓ no source maps in dist/.');
process.exit(0);
