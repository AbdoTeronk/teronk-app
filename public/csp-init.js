/**
 * csp-init.js — Pre-hydration initialization (CSP-compliant external script)
 * V50 CSP HARDENING: Extracted from inline <script> to allow removing 'unsafe-inline'
 *
 * This script runs BEFORE React hydration for:
 * 1. Theme detection (dark/light mode from localStorage or system preference)
 * 2. Font stylesheet activation (Google Fonts non-blocking load)
 * 3. CSP init flag and nonce utility
 * 4. RTL/LTR direction detection
 * 5. Performance metrics initialization
 * 6. Preload hints for critical resources
 */
(function () {
  'use strict';

  // ─── Performance Marker ─────────────────────────────────────────────
  // Mark when CSP init started for performance monitoring
  if (typeof performance !== 'undefined' && performance.mark) {
    performance.mark('csp-init-start');
  }

  // ─── Theme Detection ──────────────────────────────────────────────
  // Applies dark/light class to <html> before first paint to prevent FOUC
  try {
    var stored = localStorage.getItem('teronk_theme');
    var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    var root = document.documentElement;
    
    if (stored === 'dark' || (!stored && prefersDark)) {
      root.classList.add('dark');
      root.setAttribute('data-theme', 'dark');
    } else {
      root.classList.add('light');
      root.setAttribute('data-theme', 'light');
    }

    // Listen for system theme changes and update accordingly
    var darkModeQuery = window.matchMedia('(prefers-color-scheme: dark)');
    if (darkModeQuery.addEventListener) {
      darkModeQuery.addEventListener('change', function(e) {
        if (!localStorage.getItem('teronk_theme')) {
          root.classList.toggle('dark', e.matches);
          root.classList.toggle('light', !e.matches);
          root.setAttribute('data-theme', e.matches ? 'dark' : 'light');
        }
      });
    }
  } catch (e) {
    // localStorage may be blocked in some environments
    document.documentElement.classList.add('light');
    document.documentElement.setAttribute('data-theme', 'light');
  }

  // ─── Font Stylesheet Activation ───────────────────────────────────
  // Switches Google Fonts stylesheet from media="print" to media="all"
  // This allows fonts to load without blocking render (non-blocking pattern)
  try {
    var activateFonts = function () {
      var links = document.querySelectorAll('link[rel="stylesheet"][media="print"]');
      links.forEach(function (link) {
        if (link.href && link.href.indexOf('fonts.googleapis.com') !== -1) {
          link.media = 'all';
          link.removeAttribute('id'); // Clean up unused attribute
        }
      });

      // Mark font activation complete for performance tracking
      if (typeof performance !== 'undefined' && performance.mark) {
        performance.mark('fonts-activated');
      }
    };

    if (document.readyState === 'complete' || document.readyState === 'interactive') {
      // Small delay to ensure browser has processed the DOM
      if (window.requestIdleCallback) {
        requestIdleCallback(activateFonts, { timeout: 500 });
      } else {
        setTimeout(activateFonts, 0);
      }
    } else {
      document.addEventListener('DOMContentLoaded', activateFonts);
    }
  } catch (e) {
    // Font activation failure is non-critical
  }

  // ─── RTL/LTR Direction Detection ──────────────────────────────────
  // Ensures proper text direction based on user preference or default
  try {
    var dirStored = localStorage.getItem('teronk_direction');
    if (dirStored === 'ltr' || dirStored === 'rtl') {
      document.documentElement.dir = dirStored;
    } else {
      // Default to RTL for Arabic content
      document.documentElement.dir = 'rtl';
    }
    
    // Set lang attribute based on stored preference or default
    var langStored = localStorage.getItem('teronk_language');
    if (langStored && /^[a-z]{2}(-[A-Z]{2})?$/.test(langStored)) {
      document.documentElement.lang = langStored;
    }
  } catch (e) {
    // Direction preference is optional - defaults are set in HTML
  }

  // ─── CSP Init Flag & Nonce Utility ───────────────────────────────
  // Signals that CSP init completed successfully
  // Provides nonce generation utility for dynamic script injection
  window.__TERONK_CSP_INIT = true;
  
  window.__TERONK_CSP_NONCE = function () {
    var array = new Uint8Array(16);
    crypto.getRandomValues(array);
    return Array.from(array, function (b) {
      return b.toString(16).padStart(2, '0');
    }).join('');
  };

  // ─── Reduced Motion Preference ────────────────────────────────────
  // Detects user's reduced motion preference for accessibility
  try {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.documentElement.classList.add('reduce-motion');
    }
  } catch (e) {
    // Reduced motion detection is optional
  }

  // ─── Network Status Detection ─────────────────────────────────────
  // Initial network status for offline-first behavior
  try {
    if (!navigator.onLine) {
      document.documentElement.classList.add('offline');
    }
    
    // Listen for network changes
    window.addEventListener('online', function () {
      document.documentElement.classList.remove('offline');
    });
    window.addEventListener('offline', function () {
      document.documentElement.classList.add('offline');
    });
  } catch (e) {
    // Network status API may not be available in all contexts
  }

  // ─── Viewport & Device Info ───────────────────────────────────────
  // Add useful classes for responsive design enhancements
  try {
    // Touch device detection
    if ('ontouchstart' in window || navigator.maxTouchPoints > 0) {
      document.documentElement.classList.add('touch-device');
    } else {
      document.documentElement.classList.add('pointer-device');
    }

    // High DPI display detection
    if (window.devicePixelRatio > 1) {
      document.documentElement.classList.add('retina-display');
    }

    // Mobile detection (simple check)
    if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)) {
      document.documentElement.classList.add('mobile-device');
    }
  } catch (e) {
    // Device detection failures are non-critical
  }

  // ─── Performance Marker End ───────────────────────────────────────
  if (typeof performance !== 'undefined' && performance.mark) {
    performance.mark('csp-init-end');
    if (performance.measure) {
      performance.measure('csp-init-duration', 'csp-init-start', 'csp-init-end');
    }
  }

  // ─── Preconnect Hints for Critical Third-Party Resources ──────────
  // These hints help the browser establish connections early
  try {
    var preconnectUrls = [
      'https://firestore.googleapis.com',
      'https://identitytoolkit.googleapis.com',
      'https://firebaseappcheck.googleapis.com',
      'https://firebase.googleapis.com',
      'https://www.google-analytics.com',
      'https://content-firebaseappcheck.googleapis.com'
    ];
    
    preconnectUrls.forEach(function(url) {
      var link = document.createElement('link');
      link.rel = 'preconnect';
      link.href = url;
      link.crossOrigin = 'anonymous';
      document.head.appendChild(link);
    });
  } catch (e) {
    // Preconnect hints are optional optimizations
  }
})();
