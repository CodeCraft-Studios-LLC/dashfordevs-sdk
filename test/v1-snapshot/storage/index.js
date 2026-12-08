/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Frozen v1 copy of the storage utilities (storage manager, cookies, createStorage) for client-side
 * persistence; used as a test baseline.
 */

/**
 * Storage utilities for dash4devs
 *
 * Usage:
 * import { storage, cookies, createStorage } from "dash4devs/storage";
 *
 * // Using default storage manager
 * storage.set("cart_id", "cart_123");
 * const cartId = storage.get("cart_id");
 *
 * // Using cookies directly
 * cookies.set("session", "abc123", { days: 7 });
 * const session = cookies.get("session");
 *
 * // Creating a custom storage manager
 * const sessionStore = createStorage({ type: "session" });
 */

export {
  setCookie,
  getCookie,
  deleteCookie,
  getAllCookies,
  areCookiesEnabled,
} from "./cookies.js";

export {
  StorageManager,
  createStorage,
  storage,
  isLocalStorageAvailable,
  isSessionStorageAvailable,
} from "./storage.js";

// Convenience exports
import cookies from "./cookies.js";
export { cookies };
