// Copyright 2026 Tim Perkins (tjwp) | SPDX-License-Identifier: Apache-2.0
/**
 * E2E Tests: Stale PR Badge
 *
 * Tests the header badge that indicates when local PR data is outdated
 * compared to GitHub, and the auto-refresh / manual-refresh behaviors.
 */

import { test, expect } from './fixtures.js';
import { waitForDiffToRender } from './helpers.js';

test.describe('Stale PR Badge', () => {
  test('badge is hidden when PR is not stale', async ({ page }) => {
    // Default mock returns isStale: false — badge should stay hidden
    await page.goto('/pr/test-owner/test-repo/1');
    await waitForDiffToRender(page);

    const badge = page.locator('#stale-badge');
    await expect(badge).toBeHidden();
  });

  test('badge appears when PR is stale and session has data', async ({ page }) => {
    // Override check-stale to return stale
    await page.route('**/api/pr/test-owner/test-repo/1/check-stale', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ isStale: true, prState: 'open', merged: false })
      });
    });

    // Override suggestions/check to indicate analysis has run (session data exists)
    await page.route('**/api/reviews/*/suggestions/check', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ hasSuggestions: true, analysisHasRun: true })
      });
    });

    await page.goto('/pr/test-owner/test-repo/1');
    await waitForDiffToRender(page);

    const badge = page.locator('#stale-badge');
    await expect(badge).toBeVisible();
    await expect(badge.locator('.stale-badge-text')).toHaveText('STALE');
  });

  test('auto-refreshes silently when stale and no session data', async ({ page }) => {
    let refreshCalled = false;

    // Override check-stale to return stale
    await page.route('**/api/pr/test-owner/test-repo/1/check-stale', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ isStale: true, prState: 'open', merged: false })
      });
    });

    // Override suggestions/check to indicate no analysis (no session data)
    await page.route('**/api/reviews/*/suggestions/check', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ hasSuggestions: false, analysisHasRun: false })
      });
    });

    // Override comments to return empty (no user comments)
    await page.route(/\/api\/reviews\/\d+\/comments(\?|$)/, route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, comments: [] })
      });
    });

    // Track refresh calls
    await page.route('**/api/pr/test-owner/test-repo/1/refresh', route => {
      refreshCalled = true;
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { owner: 'test-owner', repo: 'test-repo', number: 1, title: 'Test PR for E2E', id: 1 } })
      });
    });

    const refreshPromise = page.waitForRequest("**/api/pr/test-owner/test-repo/1/refresh");
    await page.goto('/pr/test-owner/test-repo/1');
    await waitForDiffToRender(page);
    await refreshPromise;

    // Badge should NOT appear (silent refresh)
    const badge = page.locator('#stale-badge');
    await expect(badge).toBeHidden();

    // Refresh should have been triggered
    expect(refreshCalled).toBe(true);
  });

  test('refreshes a requested review on a base-only change after an open draft is closed', async ({ page }) => {
    await page.clock.install();
    let base = 'abc123base';
    const staleUrl = '**/api/pr/test-owner/test-repo/1/check-stale';
    const refreshUrl = '**/api/pr/test-owner/test-repo/1/refresh';
    await page.route(staleUrl, route => route.fulfill({
      json: {
        // Simulate another tab refreshing the DB, while this tab has the old diff.
        isStale: false, prState: 'open', viewerReviewRequested: true,
        remoteHeadSha: 'def456head', remoteBaseSha: base
      }
    }));
    await page.route('**/api/reviews/*/suggestions/check', route => route.fulfill({
      json: { hasSuggestions: true, analysisHasRun: true }
    }));
    await page.route(/\/api\/reviews\/\d+\/comments(\?|$)/, route => route.fulfill({
      json: { success: true, comments: [] }
    }));
    await page.route(refreshUrl, async route => {
      const response = await route.fetch();
      const payload = await response.json();
      payload.data.base_sha = base;
      payload.data.title = 'Updated after the base moved';
      await route.fulfill({ response, json: payload });
    });

    const initialCheck = page.waitForResponse(staleUrl);
    await page.goto('/pr/test-owner/test-repo/1');
    await waitForDiffToRender(page);
    await initialCheck;
    await page.locator('.split-button-main').first().click();
    const reviewBody = page.locator('#review-body-modal');
    await reviewBody.fill('Unsubmitted review');

    base = 'updated-base';
    await page.clock.fastForward(60_000);
    const badge = page.locator('#stale-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText(/STALE/);
    await expect(badge).toHaveAttribute('title', /waiting for your draft/);
    await expect(reviewBody).toHaveValue('Unsubmitted review');
    await expect(page.getByText('Updated after the base moved', { exact: true })).toHaveCount(0);

    await page.locator('#cancel-review-btn').click();
    await page.clock.fastForward(60_000);
    await expect(page.getByText('Updated after the base moved', { exact: true }).first()).toBeVisible();
    await expect(badge).toBeHidden();
  });

  test('keeps the existing diff visible when an automatic refresh is rejected', async ({ page }) => {
    await page.route('**/api/pr/test-owner/test-repo/1/check-stale', route => route.fulfill({
      json: { isStale: true, prState: 'open', viewerReviewRequested: true }
    }));
    await page.route(/\/api\/reviews\/\d+\/comments(\?|$)/, route => route.fulfill({
      json: { success: true, comments: [] }
    }));
    await page.route('**/api/pr/test-owner/test-repo/1/refresh', route => route.fulfill({
      status: 409, json: { code: 'WORKTREE_DIRTY', error: 'Worktree has local changes' }
    }));

    await page.goto('/pr/test-owner/test-repo/1');
    await expect(page.locator('#stale-badge')).toHaveAttribute('title', /Worktree has local changes/);
    await waitForDiffToRender(page);
  });

  test('recovers from a failed first check and temporary refresh failures in the same tab', async ({ page }) => {
    await page.clock.install();
    const staleUrl = '**/api/pr/test-owner/test-repo/1/check-stale';
    const refreshUrl = '**/api/pr/test-owner/test-repo/1/refresh';
    let checks = 0;
    let refreshes = 0;
    await page.route(staleUrl, route => {
      if (++checks === 1) return route.abort('failed');
      return route.fulfill({
        json: { isStale: true, prState: 'open', viewerReviewRequested: true,
          remoteHeadSha: 'def456head', remoteBaseSha: 'updated-base' }
      });
    });
    await page.route(/\/api\/reviews\/\d+\/comments(\?|$)/, route => route.fulfill({
      json: { success: true, comments: [] }
    }));
    await page.route(refreshUrl, async route => {
      if (++refreshes === 1) return route.abort('failed');
      if (refreshes === 2) {
        return route.fulfill({ status: 503, json: { error: 'GitHub temporarily unavailable' } });
      }
      const response = await route.fetch();
      const payload = await response.json();
      payload.data.base_sha = 'updated-base';
      payload.data.title = 'Recovered review';
      await route.fulfill({ response, json: payload });
    });

    await page.goto('/pr/test-owner/test-repo/1');
    const badge = page.locator('#stale-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText(/UNVERIFIED/);

    await page.clock.fastForward(10_100);
    await expect(badge).toHaveAttribute('title', /Failed to fetch/);
    await page.clock.fastForward(20_100);
    await expect(badge).toHaveAttribute('title', /GitHub temporarily unavailable/);
    await page.clock.fastForward(40_100);
    await expect(page.getByText('Recovered review', { exact: true }).first()).toBeVisible();
    await expect(badge).toBeHidden();
  });

  test('shows MERGED badge for merged PR', async ({ page }) => {
    await page.route('**/api/pr/test-owner/test-repo/1/check-stale', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ isStale: false, prState: 'closed', merged: true })
      });
    });

    await page.goto('/pr/test-owner/test-repo/1');
    await waitForDiffToRender(page);

    const badge = page.locator('#stale-badge');
    await expect(badge).toBeVisible();
    await expect(badge.locator('.stale-badge-text')).toHaveText('MERGED');
    await expect(badge).toHaveClass(/pr-merged/);
  });

  test('shows CLOSED badge for closed PR', async ({ page }) => {
    await page.route('**/api/pr/test-owner/test-repo/1/check-stale', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ isStale: false, prState: 'closed', merged: false })
      });
    });

    await page.goto('/pr/test-owner/test-repo/1');
    await waitForDiffToRender(page);

    const badge = page.locator('#stale-badge');
    await expect(badge).toBeVisible();
    await expect(badge.locator('.stale-badge-text')).toHaveText('CLOSED');
    await expect(badge).toHaveClass(/pr-closed/);
  });
});
