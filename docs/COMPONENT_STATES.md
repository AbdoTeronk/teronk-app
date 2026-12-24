# Component State Patterns — V57

> Every page and interactive component in Teronk V57 MUST implement
> these seven states. This document defines the visual design, behavior,
> and accessibility requirements for each state.

## Overview

| State | Trigger | User Action | Priority |
|---|---|---|---|
| **Loading** | Data fetching in progress | Wait / Cancel | P0 |
| **Empty** | No data to display | Create content / Navigate | P0 |
| **Error** | Request failed | Retry / Contact support | P0 |
| **Success** | Operation completed | Continue / Dismiss | P1 |
| **Offline** | Network unavailable | Queue action / Reconnect | P1 |
| **Unauthorized** | Permission denied | Login / Request access | P1 |
| **Not Found** | Resource missing | Go back / Search | P2 |

---

## 1. Loading State

### Visual Design

```
┌─────────────────────────────────────┐
│  ▓▓▓▓▓▓▓▓▓▓  ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓   │  ← Skeleton cards
│  ▓▓▓▓▓▓▓▓  ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓   │     (animated pulse)
│  ▓▓▓▓▓▓▓▓▓▓  ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓   │
│                                     │
│  ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓  │
│  ▓▓▓▓▓▓▓▓  ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓  │
│  ▓▓▓▓▓▓▓▓  ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓  │
└─────────────────────────────────────┘
```

### Implementation Requirements

- **Use skeleton components**, not spinners, for content areas
- Skeleton should match the final layout dimensions (prevents layout shift)
- Animate with subtle pulse: `animation: pulse 1.5s ease-in-out infinite`
- Show spinner only for:
  - Full-page navigation transitions
  - Button clicks (inline spinner, button disabled)
  - Infinite scroll "load more" triggers

### Accessibility

```tsx
// Correct pattern for loading state
<div role="status" aria-live="polite" aria-busy="true">
  <SkeletonLoader /> {/* or <Spinner /> */}
  <span className="sr-only">Loading products...</span>
</div>
```

### Tokens Used

```typescript
import { tokens } from '@/styles/tokens';

const skeletonStyle = {
  backgroundColor: tokens.colors.subtle,
  animation: `pulse ${tokens.animation.duration.slow} ${tokens.animation.easing.default} infinite`,
  borderRadius: tokens.radius.md,
};
```

---

## 2. Empty State

### Visual Design

```
┌─────────────────────────────────────┐
│                                     │
│           [Illustration]            │  ← Themed SVG/icon
│         (240px × 180px)             │
│                                     │
│      No products yet                │  ← Headline (text-lg, semibold)
│                                     │
│  Be the first to list a product     │  ← Description (textSecondary)
│  and reach buyers in your area!     │
│                                     │
│      ┌───────────────────┐          │
│      │   + Add Product   │          │  ← Primary CTA
│      └───────────────────┘          │
│                                     │
└─────────────────────────────────────┘
```

### Implementation Requirements

- **Always include an illustration** — use consistent icon set
- **Clear headline** explaining what's empty
- **Supporting text** with context or next steps
- **Primary CTA button** — must be actionable
- **Optional secondary link** — "Learn more" or "Browse examples"

### Empty State Variants by Page

| Page | Headline | CTA | Illustration |
|---|---|---|---|
| Marketplace | No products available | Browse categories | Empty box |
| Profile (products) | You haven't listed anything | Add your first product | Storefront |
| Chat | No conversations yet | Start browsing | Chat bubbles |
| Notifications | All caught up! | Explore marketplace | Bell |
| Search | No results found | Clear filters | Magnifying glass |
| Favorites | No favorites yet | Browse products | Heart |

### Accessibility

```tsx
<div role="region" aria-label="Empty state">
  <img src="/illustrations/empty-products.svg" alt="" aria-hidden="true" />
  <h2>No products yet</h2>
  <p>Be the first to list a product...</p>
  <Button onClick={handleAdd}>Add Product</Button>
</div>
```

---

## 3. Error State

### Visual Design

```
┌─────────────────────────────────────┐
│  ⚠️  Something went wrong           │  ← Error icon + message
│                                     │
│  We couldn't load the products.     │  ← Description (optional detail)
│  Please try again.                  │
│                                     │
│  ┌──────────┐  ┌─────────────────┐  │
│  │   Retry   │  │  Contact Support │  │  ← Primary + Secondary
│  └──────────┘  └─────────────────┘  │
│                                     │
│  Error code: NET_ERR_FAILED         │  ← Expandable details (dev mode)
└─────────────────────────────────────┘
```

### Error Categories & Handling

| Category | Example | Auto-retry? | User Action |
|---|---|---|---|
| Network | `NET_ERR`, timeout | Yes (3x, exponential) | Check connection |
| Auth | `401`, `403` | No | Re-login |
| Not Found | `404` | No | Navigate away |
| Server | `500`, `502`, `503` | Yes (2x) | Try later |
| Rate Limit | `429` | No | Wait (show countdown) |
| Validation | `400` | No | Fix input |

### Implementation Pattern

```tsx
interface ErrorStateProps {
  error: Error;
  onRetry?: () => void;
  showErrorDetails?: boolean; // process.env.NODE_ENV === 'development'
}

function ErrorState({ error, onRetry, showErrorDetails }: ErrorStateProps) {
  const isRecoverable = isNetworkError(error) || isServerError(error);
  
  return (
    <div role="alert" aria-live="assertive">
      <Icon name="error" color={tokens.colors.error} />
      <h2>Something went wrong</h2>
      <p>{getUserFriendlyMessage(error)}</p>
      
      {onRetry && (
        <Button onClick={onRetry} variant="primary">
          Try Again
        </Button>
      )}
      
      {showErrorDetails && (
        <details>
          <summary>Error Details</summary>
          <code>{error.message}</code>
          <code>{error.stack}</code>
        </details>
      )}
    </div>
  );
}
```

### Accessibility

- Use `role="alert"` for errors that appear after page load
- Use `aria-live="assertive"` for critical errors
- Associate form errors via `aria-describedby="error-message-id"`
- Error messages must be readable by screen readers before retry button

---

## 4. Success State

### Visual Design

```
┌─────────────────────────────────────┐
│                                     │
│           ✅ Success!               │  ← Checkmark icon (success green)
│                                     │
│  Your product has been listed       │  ← Confirmation message
│  successfully.                     │
│                                     │
│  ┌──────────┐  ┌─────────────────┐  │
│  │ View Item │  │   Add Another   │  │  ← Actions
│  └──────────┘  └─────────────────┘  │
│                                     │
│  ─── or Toast variant ───           │
│  ┌──────────────────────────────┐   │
│  ✅ Product created successfully │   │  ← Auto-dismiss (3s)
│  └──────────────────────────────┘   │
└─────────────────────────────────────┘
```

### Usage Guidelines

- **Toast notifications** for quick actions (copy, like, follow)
- **Full-page success** for multi-step flows (checkout, onboarding)
- **Inline success** for form submissions (stays visible until navigate)
- Auto-dismiss toasts after 3 seconds (configurable via `tokens.animation.duration.slower`)
- Allow manual dismiss (X button)

### Accessibility

```tsx
<div role="status" aria-live="polite">
  <Icon name="check-circle" aria-hidden="true" />
  <span>Product created successfully</span>
</div>
```

---

## 5. Offline State

### Visual Design

```
┌─────────────────────────────────────┐
│  📡  You're offline                 │  ← Banner at top of page
│  Changes will sync when you're back │  ← Explanation
│                      [Dismiss] ✕    │
└─────────────────────────────────────┘

         ↓ Page content (read-only/stale) ↓

┌─────────────────────────────────────┐
│  📤  Queued: 3 actions pending      │  ← Bottom bar (if queue exists)
│  [View Queue]                       │
└─────────────────────────────────────┘
```

### Behavior Requirements

1. **Detect offline** via `navigator.onLine` + online/offline events
2. **Show banner** immediately when offline detected
3. **Allow read-only** access to cached data (Service Worker)
4. **Queue mutations** in IndexedDB for later sync
5. **Show pending count** when actions are queued
6. **Auto-sync** when connection restored (with conflict resolution)

### Implementation

```tsx
function OfflineBanner() {
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [queueLength, setQueueLength] = useState(0);
  
  useEffect(() => {
    const handleOnline = () => {
      setIsOffline(false);
      syncQueue(); // Trigger queued actions
    };
    const handleOffline = () => setIsOffline(true);
    
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);
  
  if (!isOffline && queueLength === 0) return null;
  
  return (
    <>
      {isOffline && (
        <div role="banner" aria-live="polite">
          <Icon name="wifi-off" />
          <span>You're offline. Changes will sync when you're back.</span>
          <button aria-label="Dismiss">✕</button>
        </div>
      )}
      {queueLength > 0 && (
        <div role="log" aria-label="Pending actions">
          <span>Queued: {queueLength} actions pending</span>
          <button>View Queue</button>
        </div>
      )}
    </>
  );
}
```

---

## 6. Unauthorized State

### Visual Design

```
┌─────────────────────────────────────┐
│                                     │
│           🔒 Access Denied          │  ← Lock icon
│                                     │
│  You need to sign in to view this   │  ← Explanation
│  content.                           │
│                                     │
│  ┌──────────┐  ┌─────────────────┐  │
│  │ Sign In   │  │  Create Account  │  │  ← CTAs
│  └──────────┘  └─────────────────┘  │
│                                     │
│  Need help? Contact support         │  ← Support link
│                                     │
└─────────────────────────────────────┘
```

### When to Show

- Protected route accessed without auth
- Session expired during operation
- Insufficient permissions (role-based)
- MFA not enrolled (admin routes)

### Implementation

```tsx
interface UnauthorizedStateProps {
  reason?: 'unauthenticated' | 'unauthorized' | 'mfa_required';
  onLogin?: () => void;
  onRegister?: () => void;
}

function UnauthorizedState({ reason = 'unauthenticated', onLogin, onRegister }: UnauthorizedStateProps) {
  const messages = {
    unauthenticated: {
      title: 'Sign in required',
      description: 'Please sign in to access this content.',
    },
    unauthorized: {
      title: 'Access denied',
      description: "You don't have permission to view this content.",
    },
    mfa_required: {
      title: 'MFA required',
      description: 'Please enable two-factor authentication to access admin features.',
    },
  };
  
  const { title, description } = messages[reason];
  
  return (
    <div role="region" aria-label="Access denied" aria-describedby="unauth-desc">
      <Icon name="lock" aria-hidden="true" />
      <h1>{title}</h1>
      <p id="unauth-desc">{description}</p>
      
      {reason === 'unauthenticated' && (
        <>
          <Button onClick={onLogin}>Sign In</Button>
          <Button onClick={onRegister} variant="secondary">Create Account</Button>
        </>
      )}
      
      {reason === 'mfa_required' && (
        <Button onClick={() => navigate('/settings/security')}>Set Up MFA</Button>
      )}
    </div>
  );
}
```

---

## 7. Not Found State (404)

### Visual Design

```
┌─────────────────────────────────────┐
│                                     │
│            🔍 404                   │  ← Large number
│                                     │
│         Page not found              │  ← Headline
│                                     │
│  The page you're looking for doesn't │  ← Helpful message
│  exist or has been moved.           │
│                                     │
│  ┌──────────────────┐               │
│  │   ← Back to Home  │              │  ← Primary action
│  └──────────────────┘               │
│                                     │
│  Or try:                            │  ← Suggestions
│  · Marketplace                      │
│  · Search products                  │
│  · Help Center                      │
│                                     │
└─────────────────────────────────────┘
```

### Implementation

```tsx
function NotFoundState() {
  return (
    <main role="main" aria-label="Page not found">
      <h1>404</h1>
      <h2>Page not found</h2>
      <p>The page you're looking for doesn't exist or has been moved.</p>
      
      <nav aria-label="Suggested pages">
        <Link to="/">← Back to Home</Link>
        <ul>
          <li><Link to="/marketplace">Marketplace</Link></li>
          <li><Link to="/search">Search products</Link></li>
          <li><Link to="/help">Help Center</Link></li>
        </ul>
      </nav>
    </main>
  );
}
```

### SEO Considerations

- Return actual HTTP 404 status (handled by Firebase Hosting rewrites)
- Include meta description for social sharing
- Provide structured data (JSON-LD) if applicable

---

## Component State Checklist

Use this checklist when building new components/pages:

### Required States (P0)

- [ ] **Loading**: Skeleton matches final layout, `aria-busy="true"`
- [ ] **Empty**: Illustration + headline + CTA present
- [ ] **Error**: Retry button + user-friendly message + error association

### Recommended States (P1)

- [ ] **Success**: Confirmation feedback after mutations
- [ ] **Offline**: Banner detection + action queuing
- [ ] **Unauthorized**: Login prompt + reason explanation

### Optional States (P2)

- [ ] **Not Found**: 404 page with helpful suggestions

### Cross-Cutting Concerns

- [ ] All states use design tokens (no magic values)
- [ ] All states have proper ARIA attributes
- [ ] All states are keyboard accessible
- [ ] All states respect reduced motion preferences
- [ ] All states work in RTL layouts (Arabic locale)
- [ ] All states are testable (visual regression + unit tests)

---

## Testing Each State

```typescript
// Example test patterns for component states
describe('ProductList states', () => {
  it('shows loading skeleton while fetching', async () => {
    render(<ProductList isLoading />);
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getAllByTestId('skeleton')).toHaveLength(8);
  });
  
  it('shows empty state with CTA when no products', () => {
    render(<ProductList products={[]} />);
    expect(screen.getByRole('region', { name: /empty/i })).toBeVisible();
    expect(screen.getByRole('button', { name: /add product/i })).toBeVisible();
  });
  
  it('shows error state with retry on failure', () => {
    render(<ProductList error={new Error('Failed')} />);
    expect(screen.getByRole('alert')).toBeVisible();
    expect(screen.getByRole('button', { name: /retry/i })).toBeVisible();
  });
});
```
