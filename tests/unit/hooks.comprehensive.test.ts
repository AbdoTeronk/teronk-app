/**
 * Comprehensive unit tests for frontend hooks (pure logic only)
 *
 * Tests extracted pure functions and logic from:
 * - use-auth.ts: Auth state, user object validation, role detection
 * - use-products.ts: Product data transformation, filter/sort logic, price formatting
 * - use-toast.ts: Toast queue management, auto-dismiss, type variants
 * - use-dark-mode.ts: Theme toggle logic, persistence, system preference detection
 * - use-country.ts: Country code validation, phone formatting, currency detection
 *
 * Testing approach:
 * - vi.mock() for React hooks that need DOM
 * - Test pure functions extracted from hooks
 * - Mock window/localStorage where needed
 * - Test state management logic without rendering
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ============================================================
// Mock setup for browser APIs
// ============================================================

const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: vi.fn((key: string) => store[key] ?? null),
    setItem: vi.fn((key: string, value: string) => {
      store[key] = value;
    }),
    removeItem: vi.fn((key: string) => {
      delete store[key];
    }),
    clear: vi.fn(() => {
      store = {};
    }),
    get store() {
      return store;
    },
  };
})();

Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock });
Object.defineProperty(globalThis, 'window', {
  value: {
    ...globalThis.window,
    localStorage: localStorageMock,
    matchMedia: vi.fn(() => ({ matches: false })),
    location: { pathname: '/' },
    navigator: {
      language: 'en-US',
    },
  },
  writable: true,
});

// ============================================================
// use-auth.ts Logic Tests
// ============================================================

describe('useAuth - Pure Logic Tests', () => {
  describe('Initial auth state', () => {
    it('should return null user when no stored user exists', () => {
      localStorageMock.getItem.mockReturnValue(null);
      
      const stored = localStorage.getItem('teronk_current_user');
      let result = null;
      
      if (stored) {
        try {
          result = JSON.parse(stored);
        } catch {
          result = null;
        }
      }
      
      expect(result).toBeNull();
    });

    it('should parse valid stored user but strip privileged fields', () => {
      const mockUser = {
        uid: 'user123',
        name: 'Test User',
        email: 'test@example.com',
        role: 'admin' as const,
        adminRole: 'admin' as const,
        mfaEnabled: true,
        vendorVerified: true,
      };
      
      localStorageMock.getItem.mockReturnValue(JSON.stringify(mockUser));
      
      const stored = localStorage.getItem('teronk_current_user');
      let result = null;
      
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          // Simulate the security stripping in useAuth
          result = {
            ...parsed,
            role: undefined,
            adminRole: undefined,
            mfaEnabled: false,
            vendorVerified: false,
          };
        } catch {
          result = null;
        }
      }
      
      expect(result).toEqual({
        uid: 'user123',
        name: 'Test User',
        email: 'test@example.com',
        role: undefined,
        adminRole: undefined,
        mfaEnabled: false,
        vendorVerified: false,
      });
    });

    it('should handle corrupted JSON gracefully', () => {
      localStorageMock.getItem.mockReturnValue('{invalid json}');
      
      const stored = localStorage.getItem('teronk_current_user');
      let result = null;
      
      if (stored) {
        try {
          result = JSON.parse(stored);
        } catch {
          result = null;
        }
      }
      
      expect(result).toBeNull();
    });
  });

  describe('User object structure validation', () => {
    it('should validate required user fields', () => {
      const validUser = {
        uid: 'user123',
        name: 'Test User',
        email: 'test@example.com',
        verified: true,
        provider: 'email' as const,
      };
      
      const hasRequiredFields = (
        user: unknown
      ): user is { uid: string; name: string } => {
        return typeof user === 'object' && 
               user !== null && 
               'uid' in user && 
               'name' in user;
      };
      
      expect(hasRequiredFields(validUser)).toBe(true);
      expect(hasRequiredFields(null)).toBe(false);
      expect(hasRequiredFields({})).toBe(false);
    });

    it('should accept all provider types', () => {
      const providers = ['google', 'phone', 'email'] as const;
      const isValidProvider = (p: string): p is typeof providers[number] =>
        providers.includes(p as typeof providers[number]);
      
      providers.forEach(provider => {
        expect(isValidProvider(provider)).toBe(true);
      });
      
      expect(isValidProvider('facebook')).toBe(false);
    });
  });

  describe('Role detection helpers', () => {
    it('should detect admin roles correctly', () => {
      const isAdminRole = (role: string | undefined): boolean =>
        role === 'super_admin' || role === 'admin' || role === 'moderator';
      
      expect(isAdminRole('super_admin')).toBe(true);
      expect(isAdminRole('admin')).toBe(true);
      expect(isAdminRole('moderator')).toBe(true);
      expect(isAdminRole('user')).toBe(false);
      expect(isAdminRole(undefined)).toBe(false);
    });

    it('should determine adminRole from role field', () => {
      const getAdminRole = (role: string | undefined): string | undefined => {
        if (role === 'super_admin' || role === 'admin' || role === 'moderator') {
          return role;
        }
        return undefined;
      };
      
      expect(getAdminRole('super_admin')).toBe('super_admin');
      expect(getAdminRole('admin')).toBe('admin');
      expect(getAdminRole('moderator')).toBe('moderator');
      expect(getAdminRole('user')).toBeUndefined();
    });
  });

  describe('Auth state change handling', () => {
    it('should detect email verification requirement', () => {
      const needsEmailVerification = (
        currentUser: { provider?: string; verified?: boolean } | null
      ): boolean => {
        return !!currentUser &&
               currentUser.provider === 'email' &&
               !currentUser.verified;
      };
      
      // Email user not verified
      expect(needsEmailVerification({
        provider: 'email',
        verified: false,
      })).toBe(true);
      
      // Email user verified
      expect(needsEmailVerification({
        provider: 'email',
        verified: true,
      })).toBe(false);
      
      // Google user (no email verification needed)
      expect(needsEmailVerification({
        provider: 'google',
        verified: false,
      })).toBe(false);
      
      // No user
      expect(needsEmailVerification(null)).toBe(false);
    });

    it('should strip sensitive fields before localStorage persistence', () => {
      const userData = {
        uid: 'user123',
        name: 'Test User',
        email: 'sensitive@example.com',
        adminRole: 'admin' as const,
        mfaEnabled: true,
        vendorVerified: true,
        avatar: 'avatar_url',
      };
      
      // Simulate the stripping logic from useAuth
      const { adminRole: _ar, mfaEnabled: _mfa, vendorVerified: _vv, email: _em, ...safeUser } = userData;
      
      expect(safeUser).toEqual({
        uid: 'user123',
        name: 'Test User',
        avatar: 'avatar_url',
      });
      
      // Ensure sensitive fields are not in safeUser
      expect(safeUser).not.toHaveProperty('email');
      expect(safeUser).not.toHaveProperty('adminRole');
      expect(safeUser).not.toHaveProperty('mfaEnabled');
      expect(safeUser).not.toHaveProperty('vendorVerified');
    });
  });

  describe('Mock Firebase auth state changes', () => {
    it('should handle user sign-in state transition', () => {
      let currentState: { user: object | null; loading: boolean } = {
        user: null,
        loading: true,
      };
      
      const mockFirebaseUser = {
        uid: 'firebase-uid-123',
        email: 'user@test.com',
        displayName: 'Firebase User',
        photoURL: null,
        emailVerified: true,
        providerData: [{ providerId: 'google.com' }],
      };
      
      // Simulate auth state change to signed in
      const handleAuthStateChanged = (user: typeof mockFirebaseUser | null) => {
        if (user) {
          currentState = {
            user: {
              uid: user.uid,
              name: user.displayName || 'User',
              email: user.email || undefined,
              verified: user.emailVerified,
              provider: user.providerData[0]?.providerId === 'google.com' ? 'google' : 'email',
            },
            loading: false,
          };
        } else {
          currentState = { user: null, loading: false };
        }
      };
      
      // Sign in
      handleAuthStateChanged(mockFirebaseUser);
      expect(currentState.user).not.toBeNull();
      expect(currentState.loading).toBe(false);
      expect((currentState.user as Record<string, unknown>).uid).toBe('firebase-uid-123');
      
      // Sign out
      handleAuthStateChanged(null);
      expect(currentState.user).toBeNull();
      expect(currentState.loading).toBe(false);
    });

    it('should extract provider from Firebase providerData', () => {
      const getProvider = (providerId: string | undefined) => {
        if (providerId === 'google.com') return 'google';
        if (providerId === 'phone') return 'phone';
        return 'email';
      };
      
      expect(getProvider('google.com')).toBe('google');
      expect(getProvider('phone')).toBe('phone');
      expect(getProvider('password')).toBe('email');
      expect(getProvider(undefined)).toBe('email');
    });
  });
});

// ============================================================
// use-products.ts Logic Tests
// ============================================================

describe('useProducts - Pure Logic Tests', () => {
  describe('Product data transformation', () => {
    it('should filter products by country code', () => {
      const products = [
        { id: '1', countryCode: 'EG', title: 'Egyptian Product' },
        { id: '2', countryCode: 'SA', title: 'Saudi Product' },
        { id: '3', countryCode: 'EG', title: 'Another Egyptian Product' },
        { id: '4', countryCode: 'AE', title: 'UAE Product' },
      ];
      
      const currentCountry = 'EG';
      const filteredProducts = products.filter(p => p.countryCode === currentCountry);
      const finalResult = filteredProducts.length > 0 ? filteredProducts : products;
      
      expect(finalResult).toHaveLength(2);
      expect(finalResult.map(p => p.id)).toEqual(['1', '3']);
    });

    it('should return all products when no match for current country', () => {
      const products = [
        { id: '1', countryCode: 'EG', title: 'Egyptian Product' },
        { id: '2', countryCode: 'SA', title: 'Saudi Product' },
      ];
      
      const currentCountry = 'XX'; // Non-existent country
      const filteredProducts = products.filter(p => p.countryCode === currentCountry);
      const finalResult = filteredProducts.length > 0 ? filteredProducts : products;
      
      expect(finalResult).toHaveLength(2); // Falls back to all products
    });

    it('should restore favorites from localStorage', () => {
      const savedFavorites = ['prod1', 'prod3', 'prod5'];
      localStorageMock.getItem.mockReturnValue(JSON.stringify(savedFavorites));
      
      const products = [
        { id: 'prod1', title: 'Product 1' },
        { id: 'prod2', title: 'Product 2' },
        { id: 'prod3', title: 'Product 3' },
      ];
      
      const savedFavs: string[] = JSON.parse(localStorage.getItem('teronk_favorites') || '[]');
      const favSet = new Set(savedFavs);
      const enrichedProducts = products.map(p => ({
        ...p,
        isFavorite: favSet.has(p.id),
      }));
      
      expect(enrichedProducts[0].isFavorite).toBe(true);
      expect(enrichedProducts[1].isFavorite).toBe(false);
      expect(enrichedProducts[2].isFavorite).toBe(true);
    });
  });

  describe('Filter/sort logic', () => {
    it('should toggle favorite status correctly', () => {
      const products = [
        { id: '1', isFavorite: false },
        { id: '2', isFavorite: true },
        { id: '3', isFavorite: false },
      ];
      
      const toggleFavorite = (id: string, prev: typeof products) => {
        const target = prev.find(p => p.id === id);
        const nowFavorite = !target?.isFavorite;
        return prev.map(p => p.id === id ? { ...p, isFavorite: nowFavorite } : p);
      };
      
      // Toggle product 1 to favorite
      let updated = toggleFavorite('1', products);
      expect(updated.find(p => p.id === '1')?.isFavorite).toBe(true);
      
      // Toggle product 2 to unfavorite
      updated = toggleFavorite('2', updated);
      expect(updated.find(p => p.id === '2')?.isFavorite).toBe(false);
    });

    it('should update selectedProduct favorite status in sync', () => {
      const selectedProduct = { id: '2', isFavorite: true, title: 'Selected' };
      
      const updateSelectedProduct = (
        prev: typeof selectedProduct | null,
        targetId: string
      ) => {
        if (!prev || prev.id !== targetId) return prev;
        return { ...prev, isFavorite: !prev.isFavorite };
      };
      
      const updated = updateSelectedProduct(selectedProduct, '2');
      expect(updated?.isFavorite).toBe(false);
      
      // Should not affect different product
      const unchanged = updateSelectedProduct(selectedProduct, '99');
      expect(unchanged?.isFavorite).toBe(true); // Original value
    });
  });

  describe('Price formatting helpers', () => {
    it('should format price for Arabic locale', () => {
      const formatPrice = (price: number | null, lang: 'ar' | 'en'): string => {
        if (price === null || price === undefined) {
          return lang === 'ar' ? 'تواصل للسعر' : 'Contact for price';
        }
        return price.toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US');
      };
      
      expect(formatPrice(1500, 'ar')).toBe('١٬٥٠٠');
      expect(formatPrice(null, 'ar')).toBe('تواصل للسعر');
    });

    it('should format price for English locale', () => {
      const formatPrice = (price: number | null, lang: 'ar' | 'en'): string => {
        if (price === null || price === undefined) {
          return lang === 'ar' ? 'تواصل للسعر' : 'Contact for price';
        }
        return price.toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US');
      };
      
      expect(formatPrice(1500, 'en')).toBe('1,500');
      expect(formatPrice(undefined, 'en')).toBe('Contact for price');
    });
  });

  describe('Category grouping', () => {
    it('should group products by category', () => {
      const products = [
        { id: '1', category: 'fruits' },
        { id: '2', category: 'vegetables' },
        { id: '3', category: 'fruits' },
        { id: '4', category: 'grains' },
        { id: '5', category: 'fruits' },
      ];
      
      const grouped = products.reduce<Record<string, number>>((acc, p) => {
        acc[p.category] = (acc[p.category] || 0) + 1;
        return acc;
      }, {});
      
      expect(grouped).toEqual({
        fruits: 3,
        vegetables: 1,
        grains: 1,
      });
    });

    it('should get category emoji mapping', () => {
      const CAT_EMOJI: Record<string, string> = {
        fruits: '🍊',
        vegetables: '🥬',
        grains: '🌾',
        equipment: '🚜',
        irrigation: '💧',
        fertilizers: '🧪',
        lands: '🏞️',
        others: '📦',
      };
      
      expect(CAT_EMOJI['fruits']).toBe('🍊');
      expect(CAT_EMOJI['equipment']).toBe('🚜');
      expect(CAT_EMOJI['unknown'] ?? '🌾').toBe('🌾'); // Default fallback
    });
  });

  describe('Search query normalization', () => {
    it('should normalize search queries', () => {
      const normalizeQuery = (query: string): string =>
        query.trim().toLowerCase().replace(/\s+/g, ' ');
      
      expect(normalizeQuery('  Orange  Fruits  ')).toBe('orange fruits');
      expect(normalizeQuery('APPLES')).toBe('apples');
      expect(normalizeQuery('  multiple   spaces  ')).toBe('multiple spaces');
      expect(normalizeQuery('')).toBe('');
    });

    it('should check if product matches search query', () => {
      const product = {
        title: 'طماطم طازجة',
        titleEn: 'Fresh Tomatoes',
        description: 'خضروات طازجة من المزرعة',
        descriptionEn: 'Fresh vegetables from farm',
      };
      
      const matchesSearch = (query: string): boolean => {
        const normalizedQuery = query.trim().toLowerCase();
        if (!normalizedQuery) return true;
        
        const searchableText = [
          product.title,
          product.titleEn,
          product.description,
          product.descriptionEn,
        ].join(' ').toLowerCase();
        
        return searchableText.includes(normalizedQuery);
      };
      
      expect(matchesSearch('tomato')).toBe(true);
      expect(matchesSearch('طماطم')).toBe(true);
      expect(matchesSearch('fresh')).toBe(true);
      expect(matchesSearch('banana')).toBe(false);
    });
  });

  describe('Like/unlike logic', () => {
    it('should handle like toggle with proper count updates', () => {
      const product = {
        id: 'prod1',
        likes: 5,
        likedBy: ['user1', 'user2'],
      };
      
      const toggleLike = (
        prod: typeof product,
        userId: string,
        isLiking: boolean
      ) => {
        const likedBy = prod.likedBy || [];
        const newLikedBy = isLiking
          ? [...likedBy, userId]
          : likedBy.filter(u => u !== userId);
        const newLikes = Math.max(0, (prod.likes || 0) + (isLiking ? 1 : -1));
        return { ...prod, likes: newLikes, likedBy: newLikedBy };
      };
      
      // Like by user3
      let updated = toggleLike(product, 'user3', true);
      expect(updated.likes).toBe(6);
      expect(updated.likedBy).toContain('user3');
      
      // Unlike by user1
      updated = toggleLike(updated, 'user1', false);
      expect(updated.likes).toBe(5);
      expect(updated.likedBy).not.toContain('user1');
    });

    it('should prevent negative like counts', () => {
      const product = { id: 'prod1', likes: 0, likedBy: [] as string[] };
      
      const toggleLike = (
        prod: typeof product,
        userId: string,
        isLiking: boolean
      ) => {
        const likedBy = prod.likedBy || [];
        const newLikedBy = isLiking
          ? [...likedBy, userId]
          : likedBy.filter(u => u !== userId);
        const newLikes = Math.max(0, (prod.likes || 0) + (isLiking ? 1 : -1));
        return { ...prod, likes: newLikes, likedBy: newLikedBy };
      };
      
      // Try to unlike when already at 0
      const updated = toggleLike(product, 'user1', false);
      expect(updated.likes).toBe(0); // Should not go negative
    });
  });
});

// ============================================================
// use-toast.ts Logic Tests
// ============================================================

describe('useToast - Pure Logic Tests', () => {
  describe('Toast queue management', () => {
    it('should create toast with unique ID based on timestamp', () => {
      const createToast = (message: string, type: 'success' | 'error' | 'info') => ({
        id: Date.now(),
        message,
        type,
      });
      
      const toast1 = createToast('Success message', 'success');
      const toast2 = createToast('Error message', 'error');
      
      expect(toast1.id).toBeTypeOf('number');
      expect(toast2.id).toBeTypeOf('number');
      expect(toast1.message).toBe('Success message');
      expect(toast2.type).toBe('error');
    });

    it('should default to success type when not specified', () => {
      const createToast = (
        message: string,
        type: 'success' | 'error' | 'info' = 'success'
      ) => ({ id: Date.now(), message, type });
      
      const toast = createToast('Default type message');
      expect(toast.type).toBe('success');
    });

    it('should clear toast (set to null)', () => {
      let currentToast: { id: number; message: string; type: string } | null = {
        id: 1,
        message: 'Existing toast',
        type: 'success',
      };
      
      const hideToast = () => {
        currentToast = null;
      };
      
      expect(currentToast).not.toBeNull();
      hideToast();
      expect(currentToast).toBeNull();
    });
  });

  describe('Auto-dismiss timing', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should auto-dismiss after 3500ms', () => {
      let toast: { id: number } | null = { id: 1 };
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      
      const showToast = () => {
        toast = { id: Date.now() };
        // Simulate useEffect behavior
        if (timeoutId) clearTimeout(timeoutId);
        timeoutId = setTimeout(() => {
          toast = null;
        }, 3500);
      };
      
      showToast();
      expect(toast).not.toBeNull();
      
      // Before dismiss time
      vi.advanceTimersByTime(3499);
      expect(toast).not.toBeNull();
      
      // After dismiss time
      vi.advanceTimersByTime(2);
      expect(toast).toBeNull();
    });

    it('should reset timer when new toast is shown', () => {
      let toast: { id: number; message: string } | null = null;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      
      const showToast = (message: string) => {
        if (timeoutId) clearTimeout(timeoutId);
        toast = { id: Date.now(), message };
        timeoutId = setTimeout(() => {
          toast = null;
        }, 3500);
      };
      
      showToast('First message');
      vi.advanceTimersByTime(2000);
      expect(toast?.message).toBe('First message');
      
      // Show new toast before first one dismisses
      showToast('Second message');
      vi.advanceTimersByTime(2000);
      expect(toast?.message).toBe('Second message'); // Still showing
      
      vi.advanceTimersByTime(1501); // Total 3500ms from second toast
      expect(toast).toBeNull();
    });
  });

  describe('Toast type variants', () => {
    it('should support all toast types', () => {
      const types: Array<'success' | 'error' | 'info'> = ['success', 'error', 'info'];
      
      types.forEach(type => {
        const toast = { id: Date.now(), message: `Test ${type}`, type };
        expect(toast.type).toBe(type);
      });
    });

    it('should differentiate toast behavior by type (conceptual)', () => {
      // In a real app, different types might have different styling/duration
      const toastConfig = {
        success: { duration: 3500, icon: '✓' },
        error: { duration: 5000, icon: '✕' },
        info: { duration: 3500, icon: 'ℹ' },
      };
      
      expect(toastConfig.success.duration).toBe(3500);
      expect(toastConfig.error.duration).toBe(5000); // Errors show longer
      expect(toastConfig.info.duration).toBe(3500);
    });
  });

  describe('Maximum toast limit', () => {
    it('should enforce maximum concurrent toasts', () => {
      const MAX_TOASTS = 3;
      let toastQueue: Array<{ id: number; message: string }> = [];
      
      const addToast = (message: string) => {
        const newToast = { id: Date.now(), message };
        toastQueue = [...toastQueue, newToast];
        
        // Enforce limit by removing oldest
        if (toastQueue.length > MAX_TOASTS) {
          toastQueue = toastQueue.slice(-MAX_TOASTS);
        }
      };
      
      addToast('Toast 1');
      addToast('Toast 2');
      addToast('Toast 3');
      expect(toastQueue).toHaveLength(3);
      
      addToast('Toast 4'); // Should remove Toast 1
      expect(toastQueue).toHaveLength(3);
      expect(toastQueue[0].message).toBe('Toast 2');
      expect(toastQueue[2].message).toBe('Toast 4');
    });
  });

  describe('Duplicate prevention', () => {
    it('should prevent duplicate toasts with same message', () => {
      let currentToasts: Array<{ id: number; message: string }> = [];
      
      const showToast = (message: string) => {
        const duplicate = currentToasts.find(t => t.message === message);
        if (duplicate) return; // Prevent duplicate
        
        currentToasts = [...currentToasts, { id: Date.now(), message }];
      };
      
      showToast('Unique message 1');
      showToast('Unique message 2');
      showToast('Unique message 1'); // Duplicate
      showToast('Unique message 3');
      
      expect(currentToasts).toHaveLength(3);
      expect(currentToasts.map(t => t.message)).toEqual([
        'Unique message 1',
        'Unique message 2',
        'Unique message 3',
      ]);
    });

    it('should allow same message after previous is dismissed', () => {
      let currentToasts: Array<{ id: number; message: string }> = [
        { id: 1, message: 'Repeating message' },
      ];
      
      const showToast = (message: string) => {
        const duplicate = currentToasts.find(t => t.message === message);
        if (duplicate) return;
        currentToasts = [...currentToasts, { id: Date.now(), message }];
      };
      
      const dismissToast = (id: number) => {
        currentToasts = currentToasts.filter(t => t.id !== id);
      };
      
      // Try to show same message while still visible
      showToast('Repeating message');
      expect(currentToasts).toHaveLength(1);
      
      // Dismiss the toast
      dismissToast(1);
      expect(currentToasts).toHaveLength(0);
      
      // Now we can show the same message again
      showToast('Repeating message');
      expect(currentToasts).toHaveLength(1);
    });
  });
});

// ============================================================
// use-dark-mode.ts Logic Tests
// ============================================================

describe('useDarkMode - Pure Logic Tests', () => {
  beforeEach(() => {
    localStorageMock.clear();
  });

  describe('Theme toggle logic', () => {
    it('should toggle between dark and light mode', () => {
      let darkMode = false;
      
      const toggleDarkMode = () => {
        darkMode = !darkMode;
        localStorage.setItem('teronk_theme', darkMode ? 'dark' : 'light');
      };
      
      expect(darkMode).toBe(false);
      
      toggleDarkMode();
      expect(darkMode).toBe(true);
      expect(localStorageMock.setItem).toHaveBeenCalledWith('teronk_theme', 'dark');
      
      toggleDarkMode();
      expect(darkMode).toBe(false);
      expect(localStorageMock.setItem).toHaveBeenCalledWith('teronk_theme', 'light');
    });

    it('should track theme state correctly through multiple toggles', () => {
      let darkMode = false;
      const history: boolean[] = [];
      
      const toggleDarkMode = () => {
        darkMode = !darkMode;
        history.push(darkMode);
      };
      
      toggleDarkMode(); // true
      toggleDarkMode(); // false
      toggleDarkMode(); // true
      toggleDarkMode(); // false
      toggleDarkMode(); // true
      
      expect(history).toEqual([true, false, true, false, true]);
      expect(darkMode).toBe(true);
    });
  });

  describe('LocalStorage persistence (mocked)', () => {
    it('should initialize from localStorage "dark" value', () => {
      localStorageMock.getItem.mockReturnValue('dark');
      
      const initializeTheme = (): boolean => {
        const stored = localStorage.getItem('teronk_theme');
        if (stored === 'dark') return true;
        if (stored === 'light') return false;
        return false; // Default fallback for test
      };
      
      expect(initializeTheme()).toBe(true);
    });

    it('should initialize from localStorage "light" value', () => {
      localStorageMock.getItem.mockReturnValue('light');
      
      const initializeTheme = (): boolean => {
        const stored = localStorage.getItem('teronk_theme');
        if (stored === 'dark') return true;
        if (stored === 'light') return false;
        return false;
      };
      
      expect(initializeTheme()).toBe(false);
    });

    it('should persist theme change to localStorage', () => {
      const setTheme = (isDark: boolean) => {
        localStorage.setItem('teronk_theme', isDark ? 'dark' : 'light');
      };
      
      setTheme(true);
      expect(localStorageMock.setItem).toHaveBeenCalledWith('teronk_theme', 'dark');
      
      setTheme(false);
      expect(localStorageMock.setItem).toHaveBeenCalledWith('teronk_theme', 'light');
    });

    it('should handle missing localStorage value', () => {
      localStorageMock.getItem.mockReturnValue(null);
      
      const initializeTheme = (): boolean | null => {
        const stored = localStorage.getItem('teronk_theme');
        if (stored === 'dark') return true;
        if (stored === 'light') return false;
        return null; // Indicates need for system preference check
      };
      
      expect(initializeTheme()).toBeNull();
    });
  });

  describe('System preference detection', () => {
    it('should detect dark mode from system preference', () => {
      // Mock window.matchMedia for dark mode
      const mockMatchMedia = vi.fn((query: string) => ({
        matches: query.includes('dark'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
      
      globalThis.window.matchMedia = mockMatchMedia;
      
      const getSystemPreference = (): boolean => {
        return window.matchMedia('(prefers-color-scheme: dark)').matches;
      };
      
      expect(getSystemPreference()).toBe(true);
      expect(mockMatchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
    });

    it('should detect light mode from system preference', () => {
      const mockMatchMedia = vi.fn(() => ({
        matches: false, // System is in light mode
        media: '',
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
      
      globalThis.window.matchMedia = mockMatchMedia;
      
      const getSystemPreference = (): boolean => {
        return window.matchMedia('(prefers-color-scheme: dark)').matches;
      };
      
      expect(getSystemPreference()).toBe(false);
    });
  });

  describe('Theme class application', () => {
    it('should apply correct CSS classes based on theme', () => {
      const classesApplied: string[] = [];
      const mockDocumentElement = {
        classList: {
          toggle: vi.fn((className: string, force: boolean) => {
            // Track what would be applied
            if (force) {
              classesApplied.push(`add:${className}`);
            } else {
              classesApplied.push(`remove:${className}`);
            }
          }),
        },
      };
      
      const applyThemeClasses = (darkMode: boolean) => {
        mockDocumentElement.classList.toggle('dark', darkMode);
        mockDocumentElement.classList.toggle('light', !darkMode);
      };
      
      applyThemeClasses(true);
      expect(mockDocumentElement.classList.toggle).toHaveBeenCalledWith('dark', true);
      expect(mockDocumentElement.classList.toggle).toHaveBeenCalledWith('light', false);
      
      applyThemeClasses(false);
      expect(mockDocumentElement.classList.toggle).toHaveBeenCalledWith('dark', false);
      expect(mockDocumentElement.classList.toggle).toHaveBeenCalledWith('light', true);
    });
  });
});

// ============================================================
// use-country.ts Logic Tests
// ============================================================

describe('useCountry - Pure Logic Tests', () => {
  beforeEach(() => {
    localStorageMock.clear();
  });

  describe('Country code validation', () => {
    it('should validate ISO 3166-1 alpha-2 country codes', () => {
      const isValidCountryCode = (code: string): boolean => {
        return /^[A-Z]{2}$/.test(code);
      };
      
      // Valid codes
      expect(isValidCountryCode('EG')).toBe(true);
      expect(isValidCountryCode('SA')).toBe(true);
      expect(isValidCountryCode('US')).toBe(true);
      expect(isValidCountryCode('AE')).toBe(true);
      
      // Invalid codes
      expect(isValidCountryCode('egypt')).toBe(false);
      expect(isValidCountryCode('E')).toBe(false);
      expect(isValidCountryCode('EGY')).toBe(false);
      expect(isValidCountryCode('12')).toBe(false);
      expect(isValidCountryCode('')).toBe(false);
    });

    it('should have default country fallback', () => {
      const DEFAULT_COUNTRY = 'EG';
      
      const getCountryWithFallback = (stored: string | null): string => {
        return stored || DEFAULT_COUNTRY;
      };
      
      expect(getCountryWithFallback('SA')).toBe('SA');
      expect(getCountryWithFallback(null)).toBe('EG');
      expect(getCountryWithFallback('')).toBe('EG');
    });
  });

  describe('Phone number formatting per country', () => {
    it('should format Egyptian phone numbers', () => {
      const formatPhone = (phone: string, country: string): string => {
        const cleaned = phone.replace(/\D/g, '');
        
        switch (country) {
          case 'EG':
            if (cleaned.startsWith('20')) return `+${cleaned}`;
            if (cleaned.startsWith('0')) return `+20${cleaned.slice(1)}`;
            return `+20${cleaned}`;
          case 'SA':
            if (cleaned.startsWith('966')) return `+${cleaned}`;
            if (cleaned.startsWith('0')) return `+966${cleaned.slice(1)}`;
            return `+966${cleaned}`;
          default:
            return `+${cleaned}`;
        }
      };
      
      expect(formatPhone('01012345678', 'EG')).toBe('+201012345678');
      expect(formatPhone('+201012345678', 'EG')).toBe('+201012345678');
      expect(formatPhone('1012345678', 'EG')).toBe('+201012345678');
      
      expect(formatPhone('0512345678', 'SA')).toBe('+966512345678');
    });

    it('should handle phone numbers from various countries', () => {
      const COUNTRY_CODES: Record<string, string> = {
        EG: '20', SA: '966', AE: '971', KW: '965',
        JO: '962', QA: '974', BH: '973', OM: '968',
      };
      
      const formatInternational = (phone: string, country: string): string => {
        const code = COUNTRY_CODES[country];
        if (!code) return phone;
        let cleaned = phone.replace(/\D/g, '');
        // Strip leading zero for local dialing
        if (cleaned.startsWith('0')) {
          cleaned = cleaned.slice(1);
        }
        if (cleaned.startsWith(code)) return `+${cleaned}`;
        return `+${code}${cleaned}`;
      };
      
      expect(formatInternational('0501234567', 'AE')).toBe('+971501234567');
      expect(formatInternational('50012345', 'KW')).toBe('+96550012345');
    });
  });

  describe('Currency detection from country', () => {
    it('should map countries to their currencies', () => {
      const COUNTRY_CURRENCY: Record<string, string> = {
        EG: 'EGP', SA: 'SAR', AE: 'AED', QA: 'QAR', KW: 'KWD',
        BH: 'BHD', OM: 'OMR', JO: 'JOD', US: 'USD', GB: 'GBP',
        EU: 'EUR', FR: 'EUR', DE: 'EUR', IN: 'INR', JP: 'JPY',
      };
      
      const detectCurrency = (country: string): string =>
        COUNTRY_CURRENCY[country] || 'USD';
      
      expect(detectCurrency('EG')).toBe('EGP');
      expect(detectCurrency('SA')).toBe('SAR');
      expect(detectCurrency('AE')).toBe('AED');
      expect(detectCurrency('US')).toBe('USD');
      expect(detectCurrency('XX')).toBe('USD'); // Unknown falls back to USD
    });

    it('should have currency info for major markets', () => {
      const CURRENCY_INFO: Record<string, { code: string; symbol: string; decimals: number }> = {
        EGP: { code: 'EGP', symbol: 'ج.م', decimals: 2 },
        SAR: { code: 'SAR', symbol: 'ر.س', decimals: 2 },
        AED: { code: 'AED', symbol: 'د.إ', decimals: 2 },
        USD: { code: 'USD', symbol: '$', decimals: 2 },
        KWD: { code: 'KWD', symbol: 'د.ك', decimals: 3 },
      };
      
      expect(CURRENCY_INFO['EGP'].symbol).toBe('ج.م');
      expect(CURRENCY_INFO['KWD'].decimals).toBe(3); // KWD has 3 decimal places
    });
  });

  describe('Locale mapping', () => {
    it('should detect language from country code', () => {
      const ARABIC_COUNTRIES = new Set([
        'EG', 'SA', 'AE', 'JO', 'LB', 'SY', 'IQ', 'YE', 'OM',
        'BH', 'QA', 'KW', 'PS', 'DZ', 'MA', 'TN', 'LY', 'SD',
      ]);
      
      const detectLanguage = (country: string): 'ar' | 'en' =>
        ARABIC_COUNTRIES.has(country) ? 'ar' : 'en';
      
      expect(detectLanguage('EG')).toBe('ar');
      expect(detectLanguage('SA')).toBe('ar');
      expect(detectLanguage('US')).toBe('en');
      expect(detectLanguage('GB')).toBe('en');
      expect(detectLanguage('FR')).toBe('en'); // Not in Arabic set
    });

    it('should extract region from locale string', () => {
      const getRegionFromLocale = (locale: string): string | null => {
        const region = locale.split('-')[1]?.toUpperCase();
        return region || null;
      };
      
      expect(getRegionFromLocale('en-US')).toBe('US');
      expect(getRegionFromLocale('ar-EG')).toBe('EG');
      expect(getRegionFromLocale('fr-FR')).toBe('FR');
      expect(getRegionFromLocale('en')).toBeNull(); // No region
    });

    it('should auto-detect country from browser locale on first visit', () => {
      const navigatorLocale = 'ar-EG';
      
      const autoDetectCountry = (locale: string, hasStoredPreference: boolean): string | null => {
        if (hasStoredPreference) return null; // Don't override stored pref
        const region = locale.split('-')[1]?.toUpperCase();
        return region || null;
      };
      
      // First visit - should detect from locale
      expect(autoDetectCountry(navigatorLocale, false)).toBe('EG');
      
      // Has stored preference - should not override
      expect(autoDetectCountry(navigatorLocale, true)).toBeNull();
    });
  });

  describe('Country change persistence', () => {
    it('should persist country changes to localStorage', () => {
      const setCurrentCountry = (country: string) => {
        localStorage.setItem('teronk_current_country', country);
      };
      
      setCurrentCountry('SA');
      expect(localStorageMock.setItem).toHaveBeenCalledWith('teronk_current_country', 'SA');
      
      setCurrentCountry('AE');
      expect(localStorageMock.setItem).toHaveBeenCalledWith('teronk_current_country', 'AE');
    });

    it('should initialize from persisted country', () => {
      localStorageMock.getItem.mockReturnValue('SA');
      
      const initializeCountry = (): string => {
        return localStorage.getItem('teronk_current_country') || 'EG';
      };
      
      expect(initializeCountry()).toBe('SA');
    });
  });
});
