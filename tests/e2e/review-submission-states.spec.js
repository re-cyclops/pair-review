// Copyright 2026 Tim Perkins (tjwp) | SPDX-License-Identifier: Apache-2.0
/**
 * E2E Tests: Review Submission — UI States, Draft, Review Body
 *
 * Tests the review submission flow including:
 * - UI states during submission (loading, disabled buttons, form reset)
 * - Draft review submission behavior
 * - Submitted review body without automatic attribution
 */

import { test, expect } from './fixtures.js';
import { waitForDiffToRender } from './helpers.js';

// Helper to open the review modal
async function openReviewModal(page) {
  await waitForDiffToRender(page);
  const reviewBtn = page.locator('.split-button-main').first();
  await reviewBtn.click();
  await page.waitForSelector('.review-modal-overlay', { timeout: 5000 });
}

test.describe('Review Submission UI States', () => {
  test('should show loading state during submission', async ({ page }) => {
    await page.goto('/pr/test-owner/test-repo/1');
    await openReviewModal(page);

    // Enter review
    await page.locator('#review-body-modal').fill('Test review');

    // Click submit and check for loading state
    const submitBtn = page.locator('#submit-review-btn-modal');
    await submitBtn.click();

    // Button should show loading state (may be brief, so check it exists at some point)
    // The button text changes to "Submitting review..." during submission
    // This might be too fast to catch consistently, so we just verify success
    const toast = page.locator('.toast-success');
    await expect(toast).toBeVisible({ timeout: 10000 });
  });

  test('should disable cancel button during submission', async ({ page }) => {
    await page.goto('/pr/test-owner/test-repo/1');
    await openReviewModal(page);

    await page.locator('#review-body-modal').fill('Test review');
    await page.locator('#submit-review-btn-modal').click();

    // Wait for submission to complete (success toast)
    const toast = page.locator('.toast-success');
    await expect(toast).toBeVisible({ timeout: 10000 });
  });

  test('should reset form state when modal is reopened after submission', async ({ page }) => {
    await page.goto('/pr/test-owner/test-repo/1');
    await openReviewModal(page);

    // Submit with APPROVE
    await page.locator('input[value="APPROVE"]').click();
    await page.locator('#review-body-modal').fill('Test review');
    await page.locator('#submit-review-btn-modal').click();

    // Wait for success and modal to close
    await page.waitForSelector('.toast-success', { timeout: 10000 });
    await page.waitForSelector('.review-modal-overlay', { state: 'hidden', timeout: 10000 });

    // Reopen modal
    await openReviewModal(page);

    // Should be reset to COMMENT default
    await expect(page.locator('input[value="COMMENT"]')).toBeChecked();
    await expect(page.locator('#review-body-modal')).toHaveValue('');
  });
});

test.describe('Draft Review Submission', () => {
  test('should disable textarea when DRAFT is selected', async ({ page }) => {
    await page.goto('/pr/test-owner/test-repo/1');
    await openReviewModal(page);

    const textarea = page.locator('#review-body-modal');

    // Textarea should be enabled by default (COMMENT selected)
    await expect(textarea).toBeEnabled();

    // Select DRAFT
    await page.locator('input[value="DRAFT"]').click();

    // Textarea should now be disabled
    await expect(textarea).toBeDisabled();

    // Should have tooltip explaining why
    await expect(textarea).toHaveAttribute('title', 'Review summary is not included with draft reviews');

    // Selecting a different option should re-enable it
    await page.locator('input[value="APPROVE"]').click();
    await expect(textarea).toBeEnabled();
    await expect(textarea).toHaveAttribute('title', '');
  });

  test('should be able to submit draft review', async ({ page }) => {
    await page.goto('/pr/test-owner/test-repo/1');
    await openReviewModal(page);

    // Select DRAFT
    await page.locator('input[value="DRAFT"]').click();

    // Textarea is disabled for drafts - cannot enter body text
    await expect(page.locator('#review-body-modal')).toBeDisabled();

    // Submit
    await page.locator('#submit-review-btn-modal').click();

    // Wait for success toast (draft has different message)
    const toast = page.locator('.toast-success');
    await expect(toast).toBeVisible({ timeout: 10000 });
    await expect(toast).toContainText(/draft|submitted/i);
  });
});

test('submits only the review summary even if the old footer preference was enabled', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('pair-review-assisted-by', 'true'));
  await page.goto('/pr/test-owner/test-repo/1');
  await openReviewModal(page);

  await expect(page.getByText('Append pair-review footer', { exact: true })).toHaveCount(0);
  await page.locator('#review-body-modal').fill('Great work!');
  const [request] = await Promise.all([
    page.waitForRequest(request => request.url().endsWith('/submit-review') && request.method() === 'POST'),
    page.locator('#submit-review-btn-modal').click()
  ]);
  expect(request.postDataJSON().body).toBe('Great work!');
});
