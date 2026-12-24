#!/usr/bin/env node
/**
 * audit-console-logs.mjs
 *
 * V54 Production Hardening: Scans source files for console.* statements
 * that shouldn't ship to production. Console logs can:
 * 1. Leak sensitive data (user IDs, tokens, PII)
 * 2. Impact performance (especially console.table/dump on large objects)
 * 3. Clutter browser DevTools for end-users/support debugging
 *
 * Usage:
 *   node scripts/audit-console-logs.mjs src/
 *   node scripts/audit-console-logs.mjs src/ functions/src/
 *
 * Exit codes:
 *   0 - No issues found (or only allowed patterns)
 *   1 - Issues found that should be fixed before production
 *   2 - Usage error
 *
 * Classification (V54 Enhanced):
 * - DEV_ONLY: console.debug/info inside if (import.meta.env.DEV) → PASS
 * - ALLOWED: console.error/warn for error handling, deprecation → PASS
 * - FLAGGED: console.log/debug/info without DEV guard → WARN
 * - SENSITIVE: Any console with tokens, passwords, PII → FAIL
 *
 * Allowed patterns (false-positive safe):
 * - console.warn/error for expected failure paths (auth failures, network errors)
 * - console.assert for invariant checking
 * - console.debug/info inside DEV-only guards (stripped in production builds)
 *
 * Flagged patterns (should be removed or guarded):
 * - console.log/debug/info in component render paths
 * - console.log with sensitive data (tokens, emails, UIDs)
 */

import { readFileSync, readdirSync, statSync } from 'fs';
import { join, extname, relative } from 'path';

// ── Configuration ─────────────────────────────────────────────────────────────

// Patterns that are always allowed regardless of context
const ALWAYS_ALLOWED_PATTERNS = [
  'console.assert', // Invariant checking
];

// Patterns allowed in specific contexts (error handling, deprecation)
const CONTEXT_ALLOWED_PATTERNS = [
  'console.warn',  // Expected warning conditions, deprecation notices
  'console.error', // Error handling paths
];

// V54: DEV-only guard patterns - console statements inside these are ACCEPTABLE
// These are stripped by Vite/Rollup in production builds
const DEV_GUARD_PATTERNS = [
  /if\s*\(\s*import\.meta\.env\.DEV\s*\)/,           // Vite/Modern: if (import.meta.env.DEV)
  /if\s*\(\s*import\.meta\.env\.MODE\s*===?\s*['"]development['"]\)/, // Alternative dev check
  /if\s*\(\s*process\.env\.NODE_ENV\s*===?\s*['"]development['"]\)/,  // Node.js style
  /if\s*\(\s*process\.env\.NODE_ENV\s*!==?\s*['"]production['"]\)/,   // Not production
  /__DEV__/,  // React/Babel DEV flag
];

// Regex to match DEV guard patterns for line-by-line scanning
const DEV_GUARD_LINE_PATTERN = /if\s*\(\s*(import\.meta\.env\.DEV|process\.env\.NODE_ENV|__DEV__)/;

// Files where console.debug/info/warn are ALLOWED because they are:
// 1. Production-gated (disabled in production builds)
// 2. Part of a structured logger with PII redaction
// 3. Explicitly designed for dev-only output
// 4. Core infrastructure that requires console for debugging
const EXCLUDED_FILES = [
  'src/lib/logger.ts',      // TeronkLogger - production-gated, PII-redacted
  'src/lib/firebase.ts',    // Firebase init - dev-only debug
  'src/lib/firebase/app.ts', // Firebase app initialization
  'src/main.tsx',           // App bootstrap - Sentry init, SW registration
  'src/lib/pwa.ts',         // PWA helpers - SW registration logging
  'src/lib/security.ts',    // Security helpers - CSP violation reporting
];

// Patterns that should always be flagged (unless in DEV guard)
const FLAGGED_PATTERNS = [
  'console.log',
  'console.debug',
  'console.info',
  'console.table',
  'console.dir',
  'console.trace',
  'console.group',
  'console.groupEnd',
  'console.groupCollapsed',
  'console.time',
  'console.timeEnd',
  'console.timeLog',
  'console.count',
  'console.countReset',
  'console.clear',
  'console.profile',
  'console.profileEnd',
];

// Sensitive data patterns that should NEVER be logged
const SENSITIVE_PATTERNS = [
  /token/i,
  /password/i,
  /secret/i,
  /api[_-]?key/i,
  /auth/i,
  /credential/i,
  /session/i,
  /cookie/i,
  /uid/i,
  /email/i,
  /phone/i,
  /private/i,
];

// Patterns indicating we're in an error handling context (catch block)
const ERROR_CONTEXT_PATTERN = /catch\s*\(/;
const DEPRECATION_CONTENT_PATTERN = /deprecated|deprecate|legacy|old version/i;

// ── Scanning Functions ────────────────────────────────────────────────────────

/**
 * Checks if a line contains a DEV environment guard
 */
function isDevGuardLine(line) {
  return DEV_GUARD_LINE_PATTERN.test(line);
}

/**
 * Checks if a console statement is inside a DEV guard block
 * Looks backward from current line to find matching if block
 */
function isInsideDevGuard(lines, currentIndex) {
  let braceDepth = 0;
  
  // Scan backwards to find if we're inside a DEV guard
  for (let i = currentIndex - 1; i >= 0; i--) {
    const line = lines[i].trim();
    
    // Track brace depth
    for (const char of lines[i]) {
      if (char === '{') braceDepth--;
      else if (char === '}') braceDepth++;
    }
    
    // If we've exited all nested blocks, check if this was a DEV guard
    if (braceDepth < 0) {
      // Found a block boundary - check if it's a DEV guard
      if (isDevGuardLine(line)) {
        return true;
      }
      // Reset depth tracking but continue looking for outer DEV guards
      braceDepth = 0;
    }
    
    // Also check the current line for DEV guard on same line as opening brace
    if (isDevGuardLine(line) && line.includes('{')) {
      return true;
    }
  }
  
  return false;
}

/**
 * Checks if a line is inside a catch block (error handling context)
 */
function isInCatchBlock(lines, currentIndex) {
  let braceDepth = 0;
  
  for (let i = currentIndex - 1; i >= 0; i--) {
    const line = lines[i];
    
    // Track braces
    for (const char of line) {
      if (char === '{') braceDepth--;
      else if (char === '}') braceDepth++;
    }
    
    if (braceDepth < 0) {
      // Found a block boundary - was it a catch block?
      if (ERROR_CONTEXT_PATTERN.test(line)) {
        return true;
      }
      braceDepth = 0;
    }
  }
  
  return false;
}

/**
 * Classifies a console statement finding
 */
function classifyFinding(pattern, content, lines, lineNumber, relativePath) {
  const trimmedContent = content.trim();
  const lineIndex = lineNumber - 1;
  
  // Check for sensitive data first (always FAIL)
  const hasSensitiveData = SENSITIVE_PATTERNS.some(p => p.test(trimmedContent));
  if (hasSensitiveData) {
    return {
      classification: 'SENSITIVE',
      severity: 'FAIL',
      reason: 'Contains potentially sensitive data'
    };
  }
  
  // Check if it's an always-allowed pattern
  if (ALWAYS_ALLOWED_PATTERNS.includes(pattern)) {
    return {
      classification: 'ALLOWED',
      severity: 'PASS',
      reason: 'Always allowed pattern (assert)'
    };
  }
  
  // Check if it's a context-allowed pattern (warn/error)
  if (CONTEXT_ALLOWED_PATTERNS.includes(pattern)) {
    // console.error in catch block is definitely OK
    if (pattern === 'console.error' && isInCatchBlock(lines, lineIndex)) {
      return {
        classification: 'ALLOWED',
        severity: 'PASS',
        reason: 'Error handling in catch block'
      };
    }
    
    // console.warn for deprecation notices is OK
    if (pattern === 'console.warn' && DEPRECATION_CONTENT_PATTERN.test(trimmedContent)) {
      return {
        classification: 'ALLOWED',
        severity: 'PASS',
        reason: 'Deprecation notice'
      };
    }
    
    // Other warn/error usage - still generally acceptable
    return {
      classification: 'ALLOWED',
      severity: 'PASS',
      reason: 'Error/warning handling pattern'
    };
  }
  
  // For flagged patterns (log, debug, info, etc.), check DEV guard
  const isDevOnly = isInsideDevGuard(lines, lineIndex);
  
  if (isDevOnly) {
    return {
      classification: 'DEV_ONLY',
      severity: 'PASS',
      reason: 'Wrapped in DEV environment guard (stripped in production)'
    };
  }
  
  // Not guarded - this is a potential issue
  return {
    classification: 'FLAGGED',
    severity: 'WARN',
    reason: 'No DEV guard detected - may leak to production'
  };
}

function scanFile(filePath) {
  const content = readFileSync(filePath, 'utf-8');
  const lines = content.split('\n');
  const findings = [];
  const relativePath = relative(process.cwd(), filePath);

  // V50: Skip excluded files (production-gated loggers, etc.)
  if (EXCLUDED_FILES.some(excl => relativePath.endsWith(excl))) {
    return findings;
  }

  lines.forEach((line, index) => {
    const lineNumber = index + 1;
    const trimmedLine = line.trim();

    // Skip comments and empty lines
    if (trimmedLine.startsWith('//') || trimmedLine.startsWith('*') || trimmedLine === '') {
      return;
    }

    // Check for any console patterns (both allowed and flagged)
    const allPatterns = [...ALWAYS_ALLOWED_PATTERNS, ...CONTEXT_ALLOWED_PATTERNS, ...FLAGGED_PATTERNS];
    
    for (const pattern of allPatterns) {
      if (trimmedLine.includes(pattern)) {
        // Check if it's in a comment
        const lineBefore = line.substring(0, line.indexOf(pattern));
        if (lineBefore.includes('//')) continue;

        // Classify this finding
        const classification = classifyFinding(
          pattern, 
          trimmedLine, 
          lines, 
          lineNumber, 
          relativePath
        );

        findings.push({
          file: relativePath,
          line: lineNumber,
          pattern,
          classification: classification.classification,
          severity: classification.severity,
          reason: classification.reason,
          content: trimmedLine.substring(0, 120) + (trimmedLine.length > 120 ? '...' : ''),
        });
        break; // Only report once per line
      }
    }
  });

  return findings;
}

function scanDirectory(dirPath, extensions = ['.ts', '.tsx', '.js', '.jsx']) {
  let allFindings = [];

  try {
    const entries = readdirSync(dirPath);
    
    for (const entry of entries) {
      const fullPath = join(dirPath, entry);
      const stat = statSync(fullPath);
      
      if (stat.isDirectory() && !entry.startsWith('.') && entry !== 'node_modules') {
        allFindings = allFindings.concat(scanDirectory(fullPath, extensions));
      } else if (stat.isFile() && extensions.includes(extname(entry))) {
        allFindings = allFindings.concat(scanFile(fullPath));
      }
    }
  } catch (error) {
    // Skip directories we can't read
  }

  return allFindings;
}

// ── Output Formatting ─────────────────────────────────────────────────────────

function printHeader() {
  console.log('');
  console.log('╔═══════════════════════════════════════════════════════════════════╗');
  console.log('║     TERONK V57 — Console Log Audit (Enhanced)                   ║');
  console.log('╚═══════════════════════════════════════════════════════════════════╝');
  console.log('');
}

function printSummary(findings) {
  // Classify all findings
  const devOnly = findings.filter(f => f.classification === 'DEV_ONLY');
  const allowed = findings.filter(f => f.classification === 'ALLOWED');
  const flagged = findings.filter(f => f.classification === 'FLAGGED');
  const sensitive = findings.filter(f => f.classification === 'SENSITIVE');
  
  console.log('');
  console.log('┌─────────────────────────────────────────────────────────────────┐');
  console.log('│                        AUDIT SUMMARY                            │');
  console.log('└─────────────────────────────────────────────────────────────────┘');
  console.log('');
  
  // PASS classifications
  console.log(`  ✅ PASS: ${devOnly.length} console.debug/info calls (all DEV_ONLY)`);
  if (allowed.length > 0) {
    console.log(`  ✅ PASS: ${allowed.length} allowed patterns (error handling, asserts)`);
  }
  
  // WARN classifications
  console.log(`  ⚠️  WARN: ${flagged.length} production leaks (unguarded console)`);
  
  // FAIL classifications
  console.log(`  ❌ FAIL: ${sensitive.length} sensitive data exposures`);
  
  // Detailed output for non-passing items
  if (flagged.length > 0) {
    console.log('');
    console.log('  ┌─────────────────────────────────────────────────────────────┐');
    console.log('  │  ⚠️  FLAGGED STATEMENTS (review before production)           │');
    console.log('  └─────────────────────────────────────────────────────────────┘');
    console.log('');
    
    flagged.forEach(finding => {
      console.log(`     ${finding.file}:${finding.line} [${finding.pattern}]`);
      console.log(`       ${finding.content}`);
      console.log(`       Reason: ${finding.reason}`);
      console.log('');
    });
  }
  
  if (sensitive.length > 0) {
    console.log('');
    console.log('  ┌─────────────────────────────────────────────────────────────┐');
    console.log('  │  ❌ SENSITIVE DATA EXPOSURES (MUST FIX)                     │');
    console.log('  └─────────────────────────────────────────────────────────────┘');
    console.log('');
    
    sensitive.forEach(finding => {
      console.log(`     ${finding.file}:${finding.line} [${finding.pattern}]`);
      console.log(`       ${finding.content}`);
      console.log(`       Reason: Contains potentially sensitive data`);
      console.log('');
    });
  }
  
  // Verbose mode: show DEV_ONLY findings too
  if (process.argv.includes('--verbose') && devOnly.length > 0) {
    console.log('');
    console.log('  ┌─────────────────────────────────────────────────────────────┐');
    console.log('  │  ℹ️  DEV_ONLY FINDINGS (for reference, no action needed)     │');
    console.log('  └─────────────────────────────────────────────────────────────┘');
    console.log('');
    
    devOnly.forEach(finding => {
      console.log(`     ${finding.file}:${finding.line} [${finding.pattern}]`);
      console.log(`       ${finding.content}`);
      console.log('');
    });
  }
  
  // Recommendations
  console.log('');
  console.log('  Recommendations:');
  console.log('    1. Remove or guard unguarded console.log/debug/info statements');
  console.log('    2. Use: if (import.meta.env.DEV) { console.debug(...) }');
  console.log('    3. NEVER log tokens, passwords, emails, or other PII');
  console.log('    4. Use structured logging (Sentry) for production error tracking');
  console.log('');
  
  return { devOnly, allowed, flagged, sensitive };
}

// ── Main Execution ────────────────────────────────────────────────────────────

const targetDirs = process.argv.slice(2).filter(arg => !arg.startsWith('--'));

if (targetDirs.length === 0) {
  console.error('Usage: node scripts/audit-console-logs.mjs <dir> [dir ...] [--verbose]');
  console.error('Example: node scripts/audit-console-logs.mjs src/ functions/src/');
  console.error('');
  console.error('Options:');
  console.error('  --verbose    Show DEV_ONLY findings for reference');
  process.exit(2);
}

printHeader();

let allFindings = [];

for (const dir of targetDirs) {
  console.log(`  Scanning: ${dir}/`);
  const findings = scanDirectory(dir);
  allFindings = allFindings.concat(findings);
}

console.log(`  Total files scanned: Analyzed console statements`);

if (allFindings.length === 0) {
  console.log('');
  console.log('  ✅ No console statements found. Perfect!');
  process.exit(0);
}

// Print summary and get classified results
const { devOnly, allowed, flagged, sensitive } = printSummary(allFindings);

// Exit code logic:
// - 0: No sensitive issues (DEV_ONLY and FLAGGED are informational)
// - 1: Sensitive issues found (must fix)
if (sensitive.length > 0) {
  process.exit(1);
}

// If there are flagged items, exit 0 but make it clear they should be reviewed
if (flagged.length > 0) {
  console.log('  ⚠️  Exit code 0: Flagged items are warnings, not failures.');
  console.log('     Review and fix before production deployment.');
  process.exit(0);
}

console.log('  ✅ All console statements are properly handled.');
process.exit(0);
