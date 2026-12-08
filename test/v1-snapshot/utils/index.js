/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Frozen v1 copy of the utils barrel file re-exporting price formatting helpers such as formatPrice
 * and formatPercent; used as a test baseline.
 */

/**
 * Utility functions for dash4devs
 */

export {
  formatPrice,
  formatPercent,
  calculateDiscountPercent,
  parsePrice,
} from "./price.js";

export {
  formatLoyaltyBalance,
  showsCashBack,
  earnRatePercent,
} from "./loyalty.js";

export {
  calculateBulkDiscount,
  getNextDiscountTier,
  getDiscountTiersSummary,
  hasBulkDiscounts,
} from "./bulk-discount.js";
