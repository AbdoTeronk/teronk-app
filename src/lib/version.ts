/**
 * TERONK V68 — Single Source of Truth for Version Metadata
 * 
 * This file is the ONLY place where the version is defined.
 * All other code imports from here.
 */
export const APP_VERSION = '70.19.0';
export const APP_VERSION_SHORT = 'V70';
export const BUILD_TIMESTAMP = new Date().toISOString();
export const RELEASE_CANDIDATE = true; // Change to false after live verification
