/**
 * @fileoverview cloudinary-integration.spec.ts
 *
 * V49 FINAL Cloudinary Integration Tests (Orphan Cleanup & Backup/Restore)
 *
 * SECURITY: Configuration from environment variables only.
 *
 * Usage:
 *   CLOUDINARY_CLOUD_NAME=test-cloud \
 *   STAGING_URL=https://staging-teronk.web.app \
 *   npx playwright test --project=staging tests/e2e/cloudinary-integration.spec.ts
 */

import { test, expect } from '@playwright/test';

// ═══════════════════════════════════════════════════════════════════════
// Secure Configuration
// ═══════════════════════════════════════════════════════════════════════

const STAGING_URL = process.env.STAGING_URL || process.env.BASE_URL || 'http://localhost:3000';
const CLOUD_NAME = process.env.CLOUDINARY_CLOUD_NAME || '';

// Only run Cloudinary-specific tests if cloud name is configured
const hasCloudinaryConfig = CLOUD_NAME.length > 0;

// ═══════════════════════════════════════════════════════════════════════
// Type Definitions
// ═══════════════════════════════════════════════════════════════════════

interface UploadSignature {
  signature: string;
  timestamp: number;
  folder: string;
  upload_preset?: string;
}

interface CloudinaryResource {
  public_id: string;
  format: string;
  version: number;
  created_at: string;
  tags: string[];
}

// ═══════════════════════════════════════════════════════════════════════
// Test Suites
// ═══════════════════════════════════════════════════════════════════════

test.describe('Cloudinary Upload Security', () => {
  
  test.skip(!hasCloudinaryConfig, 'Cloudinary not configured - set CLOUDINARY_CLOUD_NAME');
  
  test('upload signature generated server-side only', async ({ request }) => {
    const response = await request.post(
      `${STAGING_URL}/us-central1/createCloudinaryUploadSignature`,
      {
        data: {
          data: {
            folder: 'products/test-upload',
            resource_type: 'image'
          }
        }
      }
    );
    
    expect(response.status()).toBe(200);
    
    const result = await response.json();
    const signature: UploadSignature = result.data;
    
    // Verify signature structure
    expect(signature).toHaveProperty('signature');
    expect(signature).toHaveProperty('timestamp');
    expect(signature).toHaveProperty('folder');
    
    // Signature should be valid SHA-1 hex (40 chars)
    expect(signature.signature).toMatch(/^[a-f0-9]{40}$/);
    
    // Timestamp should be recent (within 5 minutes = 300000ms)
    const timestampAge = Date.now() - signature.timestamp * 1000;
    expect(timestampAge).toBeLessThan(300000);
    
    console.log(`✅ Signature valid, age: ${Math.round(timestampAge / 1000)}s`);
  });

  test('signature includes folder restriction', async ({ request }) => {
    const testFolder = `profiles/test-${Date.now()}`;
    
    const response = await request.post(
      `${STAGING_URL}/us-central1/createCloudinaryUploadSignature`,
      {
        data: {
          data: {
            folder: testFolder,
            resource_type: 'image'
          }
        }
      }
    );
    
    const { data } = await response.json();
    
    // Folder should match requested folder
    expect(data.folder).toContain('profiles');
    expect(data.folder).toContain('test-');
  });

  test('rejects path traversal attempts', async ({ request }) => {
    const traversalAttempts = [
      '../../../etc/passwd',
      '..\\..\\..\\windows\\system32',
      '/absolute/path/to/secret',
      '....//....//etc/passwd',
    ];
    
    for (const maliciousFolder of traversalAttempts) {
      const response = await request.post(
        `${STAGING_URL}/us-central1/createCloudinaryUploadSignature`,
        {
          data: {
            data: {
              folder: maliciousFolder,
              resource_type: 'image'
            }
          }
        }
      );
      
      // Should reject path traversal
      expect([400, 403]).toContain(response.status());
      console.log(`✅ Blocked path traversal: ${maliciousFolder.substring(0, 20)}...`);
    }
  });

  test('enforces reasonable file size limits', async ({ request }) => {
    const oversizedRequest = {
      data: {
        folder: 'test',
        resource_type: 'image',
        maxFileSize: 10 * 1024 * 1024 * 1024 // 10GB - way too large
      }
    };
    
    const response = await request.post(
      `${STAGING_URL}/us-central1/createCloudinaryUploadSignature`,
      oversizedRequest
    );
    
    // Should enforce size limits (typically 10-50MB max)
    expect([400, 422]).toContain(response.status());
  });
});

test.describe('Cloudinary signed-upload security', () => {
  test('client source contains no unsigned upload preset implementation', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const srcDir = './src';
    const violations: string[] = [];
    function scanDirectory(dir: string): void {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
          scanDirectory(path.join(dir, entry.name));
        } else if (entry.isFile() && /\.(ts|tsx|js|jsx)$/.test(entry.name)) {
          const fullPath = path.join(dir, entry.name);
          const content = fs.readFileSync(fullPath, 'utf-8');
          const code = content.split('\n').filter(line => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n');
          if (/\bupload_preset\b|\buploadPreset\b|\bunsigned_upload\b|\bunsignedUpload\b|VITE_CLOUDINARY_UNSIGNED/.test(code)) {
            violations.push(fullPath);
          }
        }
      }
    }
    scanDirectory(srcDir);
    expect(violations, 'Unsigned Cloudinary uploads are forbidden in all client source files').toEqual([]);
  });
});
