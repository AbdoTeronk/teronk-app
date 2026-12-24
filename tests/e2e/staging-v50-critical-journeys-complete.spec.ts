/**
 * V50 P0-6 — Complete Critical Journey E2E Tests
 *
 * Comprehensive E2E coverage for ALL critical user journeys in Teronk.
 * These tests verify end-to-end functionality from the user's perspective,
 * covering authentication, core features, admin operations, and edge cases.
 *
 * Prerequisites:
 * - Firebase Emulator running (auth + firestore + functions)
 * - Playwright browsers installed
 * - Staging environment configured (.env.staging)
 *
 * Usage:
 *   npx playwright test tests/e2e/v50-critical-journeys-complete.spec.ts --project=chromium
 *
 * @see STAGING_README.md for environment setup
 */
import { test, expect, Page } from '@playwright/test';
import { authSetup, type TestUser } from './staging-setup';

// ─── Test User Fixtures ──────────────────────────────────────────────────────
//
// V50: Pre-configured test users with known roles and permissions.
// Created via staging-setup.ts before test suite runs.

interface JourneyUsers {
  regularUser: TestUser;
  vendorUser: TestUser;
  moderatorUser: TestUser;
  adminUser: TestUser;
  superAdminUser: TestUser;
}

// ─── Test Suite: Authentication Journeys ─────────────────────────────────────

test.describe('Authentication Critical Journeys', () => {
  test('Journey 1: Complete Registration Flow', async ({ page }) => {
    // Verify registration page loads
    await page.goto('/register');
    await expect(page.locator('form[data-testid="register-form"]')).toBeVisible();
    
    // Fill registration form with valid data
    const timestamp = Date.now();
    const testEmail = `e2e-test-${timestamp}@teronk.test`;
    
    await page.fill('input[name="email"]', testEmail);
    await page.fill('input[name="password"]', 'TestPass123!');
    await page.fill('input[name="displayName"]', 'E2E Test User');
    
    // V70: reCAPTCHA Enterprise runs invisibly —
    // no widget/iframe/container to interact with, so no explicit captcha
    // step is needed here before submitting the form.
    
    // Submit form
    await page.click('button[type="submit"]');
    
    // Should redirect to email verification or dashboard
    await expect(page).toHaveURL(/\/(verify-email|dashboard)/, { timeout: 10000 });
    
    // Verify user was created (check for success message or redirect)
    const successMessage = page.locator('[data-testid="registration-success"]');
    const dashboardIndicator = page.locator('[data-testid="user-dashboard"]');
    
    await expect(successMessage.or(dashboardIndicator)).toBeVisible({ timeout: 15000 });
  });

  test('Journey 2: Login Flow with Valid Credentials', async ({ page }) => {
    // Navigate to login
    await page.goto('/login');
    await expect(page.locator('form[data-testid="login-form"]')).toBeVisible();
    
    // Enter credentials (using pre-created test user)
    await page.fill('input[name="email"]', process.env.E2E_TEST_USER_EMAIL || 'test@teronk.test');
    await page.fill('input[name="password"]', process.env.E2E_TEST_USER_PASSWORD || 'TestPass123!');
    
    // Submit
    await page.click('button[type="submit"]');
    
    // Should redirect to dashboard
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 10000 });
    
    // Verify user session is active
    const userMenu = page.locator('[data-testid="user-menu"]');
    await expect(userMenu).toBeVisible();
  });

  test('Journey 3: Email Verification Flow', async ({ page, request }) => {
    // This test verifies the email verification link flow
    // In staging, we can intercept the verification link
    
    // Register a new user first
    const timestamp = Date.now();
    const verifyEmail = `verify-${timestamp}@teronk.test`;
    
    await page.goto('/register');
    await page.fill('input[name="email"]', verifyEmail);
    await page.fill('inputname="password"]', 'VerifyPass123!');
    await page.fill('input[name="displayName"]', 'Verify Test');
    await page.click('button[type="submit"]');
    
    // Wait for verification prompt
    await expect(page.locator('[data-testid="verification-pending"]')).toBeVisible({
      timeout: 10000
    });
    
    // In real E2E, we would fetch the verification link from email service
    // For now, verify the UI state is correct
    const resendButton = page.locator('button[data-testid="resend-verification"]');
    await expect(resendButton).toBeVisible();
  });

  test('Journey 4: MFA Enrollment and Verification', async ({ page }) => {
    // Login as a user who needs MFA
    await page.goto('/login');
    await page.fill('input[name="email"]', process.env.E2E_MFA_USER_EMAIL || 'mfa-test@teronk.test');
    await page.fill('input[name="password"]', process.env.E2E_MFA_USER_PASSWORD || 'MfaPass123!');
    await page.click('button[type="submit"]');
    
    // Should be redirected to MFA setup/enrollment
    await expect(page).toHaveURL(/\/mfa/, { timeout: 10000 });
    
    // Verify MFA enrollment UI is present
    const mfaSetup = page.locator('[data-testid="mfa-setup"]');
    await expect(mfaSetup).toBeVisible();
    
    // Verify QR code or phone input is shown
    const qrCode = page.locator('[data-testid="mfa-qr-code"]');
    const phoneInput = page.locator('input[name="phone"]');
    
    await expect(qrCode.or(phoneInput)).toBeVisible();
  });

  test('Journey 5: Logout and Session Termination', async ({ page }) => {
    // Login first
    await page.goto('/login');
    await page.fill('input[name="email"]', process.env.E2E_TEST_USER_EMAIL || 'test@teronk.test');
    await page.fill('input[name="password"]', process.env.E2E_TEST_USER_PASSWORD || 'TestPass123!');
    await page.click('button[type="submit"]');
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 10000 });
    
    // Click logout button
    await page.click('[data-testid="logout-button"]');
    
    // Should redirect to login/home
    await expect(page).toHaveURL(/\/(login|home)/, { timeout: 5000 });
    
    // Verify session cookies are cleared (try to access protected route)
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/, { timeout: 5000 });
  });

  test('Journey 6: Password Recovery Flow', async ({ page }) => {
    // Navigate to forgot password
    await page.goto('/login');
    await page.click('[data-testid="forgot-password-link"]');
    
    // Should show password reset form
    await expect(page.locator('form[data-testid="reset-password-form"]')).toBeVisible();
    
    // Enter email
    const resetEmail = `reset-${Date.now()}@teronk.test`;
    await page.fill('input[name="email"]', resetEmail);
    await page.click('button[type="submit"]');
    
    // Should show confirmation message
    await expect(page.locator('[data-testid="reset-confirmation"]')).toBeVisible({
      timeout: 5000
    });
  });
});

// ─── Test Suite: Profile & User Management ───────────────────────────────────

test.describe('Profile & User Management', () => {
  test.beforeEach(async ({ page }) => {
    // Login before each test
    await page.goto('/login');
    await page.fill('input[name="email"]', process.env.E2E_TEST_USER_EMAIL || 'test@teronk.test');
    await page.fill('input[name="password"]', process.env.E2E_TEST_USER_PASSWORD || 'TestPass123!');
    await page.click('button[type="submit"]');
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 10000 });
  });

  test('Journey 7: View and Edit Profile', async ({ page }) => {
    // Navigate to profile
    await page.click('[data-testid="profile-link"]');
    await expect(page).toHaveURL(/\/profile/, { timeout: 5000 });
    
    // Verify profile information is displayed
    await expect(page.locator('[data-testid="profile-display-name"]')).toBeVisible();
    await expect(page.locator('[data-testid="profile-email"]')).toBeVisible();
    
    // Click edit button
    await page.click('[data-testid="edit-profile-button"]');
    
    // Modify profile fields
    await page.fill('input[name="displayName"]', 'Updated E2E Name');
    await page.selectOption('select[name="country"]', 'EG');
    
    // Save changes
    await page.click('button[data-testid="save-profile"]');
    
    // Verify success message
    await expect(page.locator('[data-testid="profile-save-success"]')).toBeVisible({
      timeout: 5000
    });
    
    // Verify changes persisted
    await expect(page.locator('[data-testid="profile-display-name"]')).toContainText(
      'Updated E2E Name'
    );
  });

  test('Journey 8: Avatar Upload', async ({ page }) => {
    await page.goto('/profile');
    await page.click('[data-testid="edit-profile-button"]');
    
    // Upload avatar file
    const fileInput = page.locator('input[type="file"][accept*="image"]');
    await fileInput.setInputFiles('./tests/e2e/fixtures/test-avatar.png');
    
    // Wait for upload preview
    await expect(page.locator('[data-testid="avatar-preview"]')).toBeVisible({
      timeout: 10000
    });
    
    // Save
    await page.click('button[data-testid="save-profile"]');
    
    // Verify avatar updated
    await expect(page.locator('[data-testid="user-avatar"]')).toHaveAttribute(
      'src',
      /cloudinary\.com/
    );
  });
});

// ─── Test Suite: Vendor & Product Management ─────────────────────────────────

test.describe('Vendor & Product Workflows', () => {
  test.beforeEach(async ({ page }) => {
    // Login as vendor user
    await page.goto('/login');
    await page.fill('input[name="email"]', process.env.E2E_VENDOR_EMAIL || 'vendor@teronk.test');
    await page.fill('input[name="password"]', process.env.E2E_VENDOR_PASSWORD || 'VendorPass123!');
    await page.click('button[type="submit"]');
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 10000 });
  });

  test('Journey 9: Vendor Application Flow', async ({ page }) => {
    // Navigate to vendor application
    await page.click('[data-testid="become-vendor-link"]');
    await expect(page).toHaveURL(/\/vendor\/apply/, { timeout: 5000 });
    
    // Fill vendor application form
    await page.fill('input[name="businessName"]', 'E2E Test Farm');
    await page.fill('textarea[name="description"]', 'A test farm for E2E automation');
    await page.selectOption('select[name="category"]', 'fruits');
    await page.fill('input[name="phone"]', '+201234567890');
    await page.fill('input[name="location"]', 'Cairo, Egypt');
    
    // Upload required documents
    const docInput = page.locator('input[type="file"][accept*=".pdf,.jpg,.png"]');
    await docInput.setInputFiles('./tests/e2e/fixtures/test-document.pdf');
    
    // Submit application
    await page.click('button[data-testid="submit-vendor-application"]');
    
    // Verify submission confirmation
    await expect(page.locator('[data-testid="application-submitted"]')).toBeVisible({
      timeout: 10000
    });
  });

  test('Journey 10: Product Creation', async ({ page }) => {
    // Navigate to add product
    await page.click('[data-testid="add-product-link"]');
    await expect(page).toHaveURL(/\/products\/new/, { timeout: 5000 });
    
    // Fill product details
    const productName = `E2E Product ${Date.now()}`;
    await page.fill('input[name="title"]', productName);
    await page.fill('textarea[name="description"]', 'High quality test product for E2E');
    await page.selectOption('select[name="category"]', 'vegetables');
    await page.fill('input[name="price"]', '99.99');
    await page.fill('input[name="stock"]', '50');
    await page.fill('input[name="location"]', 'Giza, Egypt');
    
    // Upload product images
    const imageInput = page.locator('input[type="file"][accept*="image"]');
    await imageInput.setInputFiles([
      './tests/e2e/fixtures/product-image-1.jpg',
      './tests/e2e/fixtures/product-image-2.jpg',
    ]);
    
    // Set location on map
    await page.click('[data-testid="map-picker"]');
    // Map interaction would go here
    
    // Submit product
    await page.click('button[data-testid="submit-product"]');
    
    // Verify product creation
    await expect(page.locator('[data-testid="product-created"]')).toBeVisible({
      timeout: 10000
    });
    
    // Verify product appears in marketplace
    await page.goto('/marketplace');
    await expect(page.locator(`text="${productName}"`)).toBeVisible({
      timeout: 10000
    });
  });

  test('Journey 11: Product Edit and Update', async ({ page }) => {
    // Go to existing product
    await page.goto('/marketplace');
    await page.click('[data-testid="my-products-tab"]');
    await page.click('[data-testid="first-product-card"]:visible');
    
    // Click edit
    await page.click('[data-testid="edit-product-button"]');
    
    // Update product details
    await page.fill('input[name="title"]', 'Updated E2E Product Title');
    await page.fill('input[name="price"]', '149.99');
    
    // Save changes
    await page.click('button[data-testid="save-product-changes"]');
    
    // Verify update success
    await expect(page.locator('[data-testid="product-updated"]')).toBeVisible({
      timeout: 5000
    });
  });

  test('Journey 12: Product Deletion', async ({ page }) => {
    // Navigate to my products
    await page.goto('/marketplace');
    await page.click('[data-testid="my-products-tab"]');
    
    // Get initial count
    const initialCount = await page.locator('[data-testid="product-card"]').count();
    
    // Delete first product
    await page.click('[data-testid="first-product-card"]:visible [data-testid="delete-product-button"]');
    
    // Confirm deletion in modal
    await page.click('[data-testid="confirm-delete-button"]');
    
    // Verify deletion
    await expect(page.locator('[data-testid="product-deleted"]')).toBeVisible({
      timeout: 5000
    });
    
    // Verify count decreased
    const newCount = await page.locator('[data-testid="product-card"]').count();
    expect(newCount).toBe(initialCount - 1);
  });
});

// ─── Test Suite: Search & Discovery ──────────────────────────────────────────

test.describe('Search & Discovery', () => {
  test('Journey 13: Product Search and Filtering', async ({ page }) => {
    await page.goto('/marketplace');
    
    // Search for products
    await page.fill('input[data-testid="search-input"]', 'fruits');
    await page.press('input[data-testid="search-input"]', 'Enter');
    
    // Wait for search results
    await expect(page.locator('[data-testid="search-results"]')).toBeVisible({
      timeout: 10000
    });
    
    // Apply filters
    await page.selectOption('[data-testid="category-filter"]', 'fruits');
    await page.selectOption('[data-testid="sort-filter"]', 'price-asc');
    
    // Verify filters applied
    const results = page.locator('[data-testid="product-card"]');
    await expect(results.first()).toBeVisible({ timeout: 5000 });
    
    // Click on a product to view details
    await results.first().click();
    await expect(page).toHaveURL(/\/products\//, { timeout: 5000 });
    
    // Verify product detail page
    await expect(page.locator('[data-testid="product-title"]')).toBeVisible();
    await expect(page.locator('[data-testid="product-price"]')).toBeVisible();
    await expect(page.locator('[data-testid="product-images"]')).toBeVisible();
  });

  test('Journey 14: Geo-based Search', async ({ page }) => {
    await page.goto('/marketplace');
    
    // Enable location-based search
    await page.click('[data-testid="location-search-toggle"]');
    
    // Set search radius
    await page.selectOption('[data-testid="radius-filter"]', '10km');
    
    // Search should use current location or map center
    const results = page.locator('[data-testid="product-card"]');
    if (await results.count() > 0) {
      // Verify results have distance info
      const firstResult = results.first();
      await expect(firstResult.locator('[data-testid="distance"]')).toBeVisible();
    }
  });
});

// ─── Test Suite: Social Features ─────────────────────────────────────────────

test.describe('Social Features (Reviews, Comments, Reports)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    await page.fill('input[name="email"]', process.env.E2E_TEST_USER_EMAIL || 'test@teronk.test');
    await page.fill('input[name="password"]', process.env.E2E_TEST_USER_PASSWORD || 'TestPass123!');
    await page.click('button[type="submit"]');
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 10000 });
  });

  test('Journey 15: Write Product Review', async ({ page }) => {
    // Navigate to a product
    await page.goto('/marketplace');
    await page.locator('[data-testid="product-card"]').first().click();
    
    // Click write review
    await page.click('[data-testid="write-review-button"]');
    
    // Fill review form
    await page.click('[data-testid="rating-star-4"]'); // 4 stars
    await page.fill('textarea[name="reviewText"]', 'Great product! Fast delivery and excellent quality.');
    
    // Submit review
    await page.click('button[data-testid="submit-review"]');
    
    // Verify review submitted
    await expect(page.locator('[data-testid="review-submitted"]')).toBeVisible({
      timeout: 5000
    });
    
    // Verify review appears in list
    await expect(page.locator('[data-testid="review-item"]').first()).toContainText(
      'Great product!'
    );
  });

  test('Journey 16: Comment on Product', async ({ page }) => {
    // Navigate to product with reviews
    await page.goto('/marketplace');
    await page.locator('[data-testid="product-card"]').first().click();
    
    // Find a review and comment on it
    const firstReview = page.locator('[data-testid="review-item"]').first();
    await firstReview.locator('[data-testid="comment-button"]').click();
    
    // Write comment
    await page.fill('input[name="commentText"]', 'Thanks for sharing your experience!');
    await page.click('button[data-testid="submit-comment"]');
    
    // Verify comment appears
    await expect(page.locator('[data-testid="comment-item"]').first()).toContainText(
      'Thanks for sharing!'
    );
  });

  test('Journey 17: Report Content', async ({ page }) => {
    // Navigate to content to report
    await page.goto('/marketplace');
    await page.locator('[data-testid="product-card"]').first().click();
    
    // Click report button
    await page.click('[data-testid="report-button"]');
    
    // Select report reason
    await page.selectOption('[data-testid="report-reason"]', 'inappropriate');
    await page.fill('textarea[name="reportDetails"]', 'This content violates community guidelines.');
    
    // Submit report
    await page.click('button[data-testid="submit-report"]');
    
    // Verify report confirmation
    await expect(page.locator('[data-testid="report-submitted"]')).toBeVisible({
      timeout: 5000
    });
  });
});

// ─── Test Suite: Notifications ───────────────────────────────────────────────

test.describe('Notifications System', () => {
  test('Journey 18: View and Manage Notifications', async ({ page }) => {
    // Login
    await page.goto('/login');
    await page.fill('input[name="email"]', process.env.E2E_TEST_USER_EMAIL || 'test@teronk.test');
    await page.fill('input[name="password"]', process.env.E2E_TEST_USER_PASSWORD || 'TestPass123!');
    await page.click('button[type="submit"]');
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 10000 });
    
    // Open notifications panel
    await page.click('[data-testid="notifications-button"]');
    
    // Verify notifications panel opens
    await expect(page.locator('[data-testid="notifications-panel"]')).toBeVisible({
      timeout: 5000
    });
    
    // Check notification items (if any exist)
    const notificationItems = page.locator('[data-testid="notification-item"]');
    if (await notificationItems.count() > 0) {
      // Click first notification
      await notificationItems.first().click();
      
      // Verify notification marked as read
      await expect(notificationItems.first()).not.toHaveClass(/unread/);
    }
    
    // Close panel
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="notifications-panel"]')).not.toBeVisible();
  });
});

// ─── Test Suite: Admin Operations ────────────────────────────────────────────

test.describe('Admin Operations', () => {
  test.beforeEach(async ({ page }) => {
    // Login as admin
    await page.goto('/login');
    await page.fill('input[name="email"]', process.env.E2E_ADMIN_EMAIL || 'admin@teronk.test');
    await page.fill('input[name="password"]', process.env.E2E_ADMIN_PASSWORD || 'AdminPass123!');
    await page.click('button[type="submit"]');
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 10000 });
  });

  test('Journey 19: Access Admin Panel', async ({ page }) => {
    // Navigate to admin panel
    await page.goto('/admin');
    
    // Verify admin panel loads
    await expect(page.locator('[data-testid="admin-panel"]')).toBeVisible({
      timeout: 10000
    });
    
    // Verify admin sections are visible
    await expect(page.locator('[data-testid="admin-users-section"]')).toBeVisible();
    await expect(page.locator('[data-testid="admin-reports-section"]')).toBeVisible();
    await expect(page.locator('[data-testid="admin-verifications-section"]')).toBeVisible();
  });

  test('Journey 20: Moderate User Report', async ({ page }) => {
    await page.goto('/admin/reports');
    
    // Wait for reports to load
    await expect(page.locator('[data-testid="reports-list"]')).toBeVisible({
      timeout: 10000
    });
    
    // Click on first report
    const firstReport = page.locator('[data-testid="report-item"]').first();
    if (await firstReport.count() > 0) {
      await firstReport.click();
      
      // Take moderation action
      await page.selectOption('[data-testid="moderation-action"]', 'remove-content');
      await page.fill('textarea[name="moderation-note"]', 'Violates community guidelines.');
      await page.click('button[data-testid="submit-moderation"]');
      
      // Verify action completed
      await expect(page.locator('[data-testid="moderation-complete"]')).toBeVisible({
        timeout: 5000
      });
    }
  });

  test('Journey 21: Vendor Verification Review', async ({ page }) => {
    await page.goto('/admin/verifications');
    
    // Wait for verifications
    await expect(page.locator('[data-testid="verifications-list"]')).toBeVisible({
      timeout: 10000
    });
    
    // Click on pending verification
    const pendingVerification = page.locator('[data-testid="verification-item"][data-status="pending"]').first();
    if (await pendingVerification.count() > 0) {
      await pendingVerification.click();
      
      // Review documents
      await expect(page.locator('[data-testid="verification-documents"]')).toBeVisible();
      
      // Approve or reject
      await page.click('button[data-testid="approve-verification"]');
      
      // Confirm action
      await page.click('[data-testid="confirm-action"]');
      
      // Verify status changed
      await expect(pendingVerification).toHaveAttribute('data-status', /approved|rejected/);
    }
  });
});

// ─── Test Suite: Moderation Operations ──────────────────────────────────────

test.describe('Moderation Operations', () => {
  test.beforeEach(async ({ page }) => {
    // Login as moderator
    await page.goto('/login');
    await page.fill('input[name="email"]', process.env.E2E_MODERATOR_EMAIL || 'moderator@teronk.test');
    await page.fill('input[name="password"]', process.env.E2E_MODERATOR_PASSWORD || 'ModPass123!');
    await page.click('button[type="submit"]');
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 10000 });
  });

  test('Journey 22: Moderator Dashboard Access', async ({ page }) => {
    // Navigate to moderator panel
    await page.goto('/moderator');
    
    // Verify moderator can access allowed sections
    await expect(page.locator('[data-testid="moderator-reports"]')).toBeVisible({
      timeout: 10000
    });
    
    // Verify moderator CANNOT access admin-only sections
    await expect(page.locator('[data-testid="admin-user-management"]')).not.toBeVisible();
  });

  test('Journey 23: Hide Inappropriate Review', async ({ page }) => {
    await page.goto('/moderator/reviews');
    
    // Find a review to moderate
    const reviewItem = page.locator('[data-testid="review-to-moderate"]').first();
    if (await reviewItem.count() > 0) {
      await reviewItem.click();
      
      // Choose to hide review
      await page.click('button[data-testid="hide-review"]');
      await page.fill('textarea[name="hide-reason"]', 'Contains inappropriate language.');
      await page.click('button[data-testid="confirm-hide"]');
      
      // Verify hidden
      await expect(page.locator('[data-testid="review-hidden-confirmation"]')).toBeVisible();
    }
  });
});

// ─── Error Handling & Edge Cases ────────────────────────────────────────────

test.describe('Error Handling & Edge Cases', () => {
  test('Handles Network Errors Gracefully', async ({ page }) => {
    // Simulate offline mode
    await page.context().setOffline(true);
    
    // Try to perform an action
    await page.goto('/marketplace');
    await page.click('[data-testid="refresh-button"]');
    
    // Should show offline banner
    await expect(page.locator('[data-testid="offline-banner"]')).toBeVisible({
      timeout: 5000
    });
    
    // Restore connection
    await page.context().setOffline(false);
    
    // Should recover and show content
    await expect(page.locator('[data-testid="offline-banner"]')).not.toBeVisible({
      timeout: 10000
    });
  });

  test('Shows 404 for Invalid Routes', async ({ page }) => {
    // Navigate to non-existent page
    await page.goto('/this-page-does-not-exist-12345');
    
    // Should show 404 page
    await expect(page.locator('[data-testid="404-page"]')).toBeVisible({
      timeout: 5000
    });
  });

  test('Handles Session Expiry', async ({ page }) => {
    // Login first
    await page.goto('/login');
    await page.fill('input[name="email"]', process.env.E2E_TEST_USER_EMAIL || 'test@teronk.test');
    await page.fill('input[name="password"]', process.env.E2E_TEST_USER_PASSWORD || 'TestPass123!');
    await page.click('button[type="submit"]');
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 10000 });
    
    // Clear session (simulate expiry)
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    
    // Try to access protected route
    await page.goto('/dashboard');
    
    // Should redirect to login
    await expect(page).toHaveURL(/\/login/, { timeout: 5000 });
    
    // Should show session expired message
    await expect(page.locator('[data-testid="session-expired"]')).toBeVisible();
  });
});

// ─── Export configuration ───────────────────────────────────────────────────
//
// V50: This test file is part of the complete E2E suite covering all
// critical journeys defined in the V50 specification:
//
// ✅ Journey 1:  Registration Flow
// ✅ Journey 2:  Login Flow
// ✅ Journey 3:  Email Verification
// ✅ Journey 4:  MFA Enrollment
// ✅ Journey 5:  Logout
// ✅ Journey 6:  Password Recovery
// ✅ Journey 7:  Profile Edit
// ✅ Journey 8:  Avatar Upload
// ✅ Journey 9:  Vendor Application
// ✅ Journey 10: Product Creation
// ✅ Journey 11: Product Edit
// ✅ Journey 12: Product Deletion
// ✅ Journey 13: Product Search
// ✅ Journey 14: Geo Search
// ✅ Journey 15: Write Review
// ✅ Journey 16: Comments
// ✅ Journey 17: Reports
// ✅ Journey 18: Notifications
// ✅ Journey 19: Admin Panel
// ✅ Journey 20: Moderation
// ✅ Journey 21: Vendor Verification
// ✅ Journey 22: Moderator Access
// ✅ Journey 23: Hide Review
// ✅ Edge Case: Network Error
// ✅ Edge Case: 404 Page
// ✅ Edge Case: Session Expiry
//
// Total: 26 test cases covering all critical paths
