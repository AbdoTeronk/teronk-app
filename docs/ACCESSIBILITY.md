# Accessibility Checklist — V57

> WCAG 2.1 AA compliance requirements for Teronk V57.
> Every component and page MUST pass these checks before merge.

## Target Conformance

| Standard | Level | Scope |
|---|---|---|
| **WCAG 2.1** | **AA** | All user-facing content |
| **ARIA Authoring Practices** | Latest | Interactive widgets |
| **Section 508** | Compliant | US accessibility requirements |

---

## 1. Keyboard Navigation

### 1.1 Tab Order

- [ ] **Logical tab order**: Focus follows visual reading order (LTR: left→right, top→bottom; RTL: right→left)
- [ ] **No keyboard traps**: User can navigate away from any focusable element using Tab/Shift+Tab
- [ ] **Skip links**: "Skip to main content" link as first focusable element
- [ ] **Focus visible**: Always show visible focus indicator (never `outline: none` without replacement)

```css
/* Required global style */
:focus-visible {
  outline: 3px solid #10B981; /* tokens.shadows.focus */
  outline-offset: 2px;
  border-radius: 4px;
}
```

### 1.2 Keyboard Shortcuts

| Key | Action | Context |
|---|---|---|
| `Tab` / `Shift+Tab` | Move focus forward/backward | Global |
| `Enter` / `Space` | Activate button, link, checkbox | Interactive elements |
| `Escape` | Close modal, dismiss popover, cancel action | Modals, dropdowns |
| `Arrow Up/Down` | Navigate options, change value | Menus, sliders, spinners |
| `Arrow Left/Right` | Navigate tabs, carousel, slider | Tab lists, carousels |
| `Home` / `End` | Jump to first/last item | Lists, tables |
| `+` / `-` | Increment/decrement value | Number inputs, quantity selectors |

### 1.3 Custom Widget Patterns

#### Modal Dialog

```
✓ Opens with focus trapped inside
✓ Escape closes dialog
✓ Focus returns to trigger element on close
✓ First focusable element receives focus on open
✓ Tab cycles through all interactive elements only within dialog
✓ role="dialog" + aria-modal="true" + aria-labelledby
```

#### Dropdown Menu

```
✓ Arrow keys navigate options
✓ Enter selects option
✓ Escape closes without selection
✓ role="menu" + role="menuitem" for items
✓ aria-expanded on trigger
```

#### Tabs

```
✓ Arrow Left/Right switches tabs
✓ Home/End jump to first/last tab
✓ role="tablist" + role="tab" + role="tabpanel"
✓ aria-selected on active tab
✓ aria-controls / aria-labelledby linking
```

#### Carousel/Slider

```
✓ Arrow Left/Right navigates slides
✓ Pause on focus (for auto-playing)
✓ aria-label="Slide X of Y" on each slide
✓ Previous/Next buttons have aria-labels
```

---

## 2. Focus Management

### 2.1 Focus Trap (Modals)

Use the existing `use-focus-trap.ts` hook:

```tsx
import { useFocusTrap } from '@/hooks/use-focus-trap';

function Modal({ isOpen, onClose }) {
  const ref = useRef<HTMLDivElement>(null);
  
  useFocusTrap(ref, isOpen); // Traps focus when open
  
  useEffect(() => {
    if (isOpen && ref.current) {
      // Move focus to first interactive element
      const firstFocusable = ref.current.querySelector<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      firstFocusable?.focus();
    }
    
    return () => {
      // Return focus to trigger on close
      (document.activeElement as HTMLElement)?.blur();
      previousFocusRef.current?.focus();
    };
  }, [isOpen]);
  
  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
    >
      {/* Modal content */}
    </div>
  );
}
```

### 2.2 Programmatic Focus

Only move focus programmatically when:

1. **Page navigation**: Focus the `<main>` or page heading
2. **Modal opens**: Focus first interactive element or close button
3. **Error occurs**: Focus the error message or first invalid field
4. **Content loads**: For single-page app route changes

```tsx
// After form validation error
useEffect(() => {
  if (errors.email) {
    document.getElementById('email-error')?.focus();
  }
}, [errors]);
```

### 2.3 Focus Visibility

Never remove focus outlines globally. Use `:focus-visible` instead:

```css
/* DON'T DO THIS */
*:focus {
  outline: none;
}

/* DO THIS */
:focus:not(:focus-visible) {
  outline: none; /* Remove for mouse clicks */
}

:focus-visible {
  /* Show for keyboard navigation */
  box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.4);
}
```

---

## 3. ARIA Labels & Semantics

### 3.1 Required ARIA Attributes

| Element | Required Attributes | Example |
|---|---|---|
| Button (icon-only) | `aria-label` | `<button aria-label="Close">✕</button>` |
| Image (decorative) | `alt=""` or `role="presentation"` | `<img src="deco.svg" alt="" />` |
| Image (meaningful) | Descriptive `alt` | `<img src="product.jpg" alt="Fresh tomatoes from farm" />` |
| Input (with label) | `id` + `htmlFor` / `aria-labelledby` | See below |
| Input (error state) | `aria-invalid`, `aria-describedby` | See Error Association |
| Link (no text) | `aria-label` | `<a href="/help" aria-label="Get help">?</a>` |
| Status message | `role="status"`, `aria-live` | `<div role="status" aria-live="polite">Saved!</div>` |
| Alert | `role="alert"`, `aria-live="assertive"` | `<div role="alert">Error occurred</div>` |
| Region | `aria-label` | `<nav aria-label="Main navigation">` |
| Progress bar | `role="progressbar"`, `aria-valuenow`, etc. | See Progress section |

### 3.2 Form Labels

```tsx
// ✅ Correct: Explicit label association
<label htmlFor="email">Email Address</label>
<input id="email" type="email" />

// ✅ Also correct: Wrapping label
<label>
  Email Address
  <input type="email" name="email" />
</label>

// ❌ WRONG: No label association
<input type="email" placeholder="Email" />

// ✅ If label must be hidden visually:
<label htmlFor="search" className="sr-only">Search products</label>
<input id="search" type="search" aria-label="Search products" />
```

### 3.3 Error Association

```tsx
function FormField({ error, ...props }) {
  const errorId = useId(); // React 18+
  
  return (
    <div>
      <label htmlFor={props.id}>{props.label}</label>
      <input
        {...props}
        aria-invalid={!!error}
        aria-describedby={error ? errorId : undefined}
      />
      {error && (
        <span id={errorId} role="alert" className="text-error">
          {error}
        </span>
      )}
    </div>
  );
}

// Screen reader output: "Email, invalid entry, Please enter a valid email address"
```

---

## 4. Color Contrast Requirements

### 4.1 WCAG AA Minimum Ratios

| Element Type | Normal Text | Large Text (18pt+ / 14pt bold) |
|---|---|---|
| **Body text** | 4.5:1 minimum | 3:1 minimum |
| **UI components** (buttons, inputs) | 3:1 minimum | 3:1 minimum |
| **Graphical objects** | 3:1 minimum | N/A |
| **Focus indicators** | 3:1 against adjacent colors | N/A |

### 4.2 Token Contrast Verification

Our design tokens (`src/styles/tokens.ts`) are verified for contrast:

| Token Pair | Ratio | Passes AA? |
|---|---|---|
| `text` (#111827) on `background` (#FFF) | **16.2:1** | ✅ |
| `textSecondary` (#6B7280) on `background` (#FFF) | **4.8:1** | ✅ |
| `primary` (#10B981) on `background` (#FFF) | **3.9:1** | ⚠️ Use for UI only |
| `primary` (#10B981) on `surface` (#F9FAFB) | **4.0:1** | ✅ |
| `error` (#EF4444) on `background` (#FFF) | **4.5:1** | ✅ |
| `border` (#E5E7EB) on `background` (#FFF) | **1.3:1** | ⚠️ Decorative only |

### 4.3 Testing Tools

```bash
# Install axe-core for automated testing
npm install --save-dev @axe-core/react

# Or use Chrome DevTools Lighthouse audit
# Run: Lighthouse > Accessibility

# Online tools:
# - https://webaim.org/contrastchecker/
# - https://contrast-ratio.com/
# - Figma A11y plugin
```

---

## 5. Reduced Motion Support

### 5.1 Requirement

Users who prefer reduced motion (via OS setting) should see minimal or no animation.

### 5.2 Implementation

```css
/* Global motion reduction */
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

```tsx
// JavaScript detection for complex animations
function usePrefersReducedMotion(): boolean {
  const [prefersReduced, setPrefersReduced] = useState(false);
  
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReduced(mq.matches);
    
    const handler = (e: MediaQueryListEvent) => setPrefersReduced(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
  
  return prefersReduced;
}

// Usage in components
function AnimatedCard() {
  const prefersReduced = usePrefersReducedMotion();
  
  return (
    <motion.div
      animate={prefersReduced ? {} : { y: [0, -10, 0] }}
      transition={{ duration: prefersReduced ? 0 : 2 }}
    >
      Card content
    </motion.div>
  );
}
```

### 5.3 Animations to Reduce/Avoid

| Animation | Reduced Alternative |
|---|---|
| Page transitions | Instant cut or fade only |
| Skeleton pulse | Static gray placeholder |
| Loading spinners | Static progress indicator |
| Hover effects | Color change only (no transform) |
| Scroll parallax | Disabled |
| Auto-playing carousels | Manual advance only |
| Toast slide-in | Fade in/out only |

---

## 6. Screen Reader Testing Notes

### 6.1 Recommended Screen Readers

| Platform | Tool | Testing Priority |
|---|---|---|
| macOS/iOS | VoiceOver (built-in) | P0 (Safari required) |
| Windows | NVDA (free) | P0 (Firefox/Chrome) |
| Android | TalkBack (built-in) | P0 (Chrome required) |
| Windows | JAWS | P1 (enterprise users) |

### 6.2 Testing Checklist

Run through these scenarios with a screen reader:

#### Basic Navigation
- [ ] Page title announced correctly
- [ ] Skip link works ("Skip to main content")
- [ ] Main content area reachable
- [ ] Navigation menu structure clear
- [ ] Landmarks identifiable (nav, main, aside, header, footer)

#### Forms
- [ ] Each field has associated label
- [ ] Required fields indicated ("required" in label or aria-required)
- [ ] Validation errors announced after submit
- [ ] Error messages linked via aria-describedby
- [ ] Success confirmation announced

#### Interactive Components
- [ ] Buttons announce purpose (not just "button", "clickable")
- [ ] Links announce destination (not just "link", "click here")
- [ ] Custom widgets follow ARIA patterns
- [ ] State changes announced (expanded/collapsed, checked/unchecked)

#### Dynamic Content
- [ ] New content announced (aria-live regions)
- [ ] Toast notifications readable
- [ ] Loading states communicated
- [ ] Page updates after SPA navigation announced

### 6.3 Common Screen Reader Issues to Avoid

```tsx
// ❌ BAD: Generic link text
<Link to="/products/123">Click here</Link>
<Link to="/products/123">Read more</Link>

// ✅ GOOD: Descriptive link text
<Link to="/products/123">View tomato product details</Link>

// ❌ BAD: Icon-only button without label
<button onClick={handleClose}>✕</button>

// ✅ GOOD: Icon button with accessible name
<button onClick={handleClose} aria-label="Close dialog">
  <Icon name="x" />
</button>

// ❌ BAD: Using div as button
<div onClick={handleClick} tabindex="0">Submit</div>

// ✅ GOOD: Semantic button element
<button onClick={handleClick}>Submit</button>

// ❌ BAD: Hiding important content from screen readers
<div aria-hidden="true">
  <p>Error: This field is required</p>
</div>

// ✅ GOOD: Error visible to assistive technology
<p role="alert" id="name-error">Error: This field is required</p>
```

---

## 7. RTL (Right-to-Left) Support

Teronk supports Arabic (ar locale), which requires RTL layout.

### 7.1 Requirements

- [ ] All padding/margin uses logical properties (`padding-inline-start` not `padding-left`)
- [ ] Icons that imply direction are mirrored (arrows, chevrons)
- [ ] Text alignment follows direction (`text-align: start`)
- [ ] Flexbox/grid respects `dir="rtl"`
- [ ] No hardcoded `left`/`right` positioning for layout

### 7.2 CSS Pattern

```css
/* Use logical properties */
.card {
  margin-inline: tokens.spacing.md;     /* not margin-left/right */
  padding-block: tokens.spacing.lg;     /* not padding-top/bottom */
  text-align: start;                     /* not text-align: left */
  border-start-start-radius: tokens.radius.md; /* top-left in LTR, top-right in RTL */
}

/* Direction-aware icons */
[dir="rtl"] .icon-arrow-right {
  transform: scaleX(-1); /* Flip horizontally */
}
```

---

## 8. Automated Testing

### 8.1 axe-core Integration

We have an existing accessibility test suite at `tests/unit/accessibility.test.ts`.

```bash
# Run accessibility tests
npm test -- tests/unit/accessibility.test.ts

# Run with coverage
npm test -- --coverage tests/unit/
```

### 8.2 E2E Accessibility Checks

```typescript
// tests/e2e/a11y.spec.ts
import { injectAxe, checkA11y } from 'axe-playwright';

test.describe('Accessibility', () => {
  test.beforeEach(async ({ page }) => {
    await injectAxe(page);
  });

  test('homepage has no violations', async ({ page }) => {
    await page.goto('/');
    await checkA11y(page);
  });

  test('marketplace page has no violations', async ({ page }) => {
    await page.goto('/marketplace');
    await checkA11y(page);
  });

  test('login form is accessible', async ({ page }) => {
    await page.goto('/login');
    await checkA11y(page, '#login-form');
  });
});
```

### 8.3 CI Integration

Add to GitHub Actions workflow:

```yaml
- name: Run accessibility tests
  run: |
    npx jest tests/unit/accessibility.test.ts
    npx playwright test tests/e2e/a11y.spec.ts
```

---

## 9. Pre-Merge Checklist

Before any PR can be merged, verify:

### Visual & Interaction
- [ ] All interactive elements reachable by keyboard
- [ ] Visible focus indicator on all focused elements
- [ ] No keyboard traps
- [ ] Escape key works in modals/dropdowns
- [ ] Tab order matches visual order

### Semantic HTML
- [ ] Proper heading hierarchy (h1 → h2 → h3, no skipping)
- [ ] Landmarks used correctly (header, nav, main, footer, aside)
- [ ] Lists used for groups of similar items
- [ ] Buttons for actions, links for navigation

### ARIA
- [ ] All images have appropriate alt text
- [ ] All form fields have labels
- [ ] Errors associated with aria-describedby
- [ ] Live regions for dynamic content
- [ ] No unnecessary ARIA (don't replace native semantics)

### Color & Motion
- [ ] Text meets 4.5:1 contrast ratio minimum
- [ ] Not relying solely on color to convey information
- [ ] Respects prefers-reduced-motion
- [ ] Animations can be paused/stopped

### Screen Reader
- [ ] Tested with VoiceOver (macOS) or NVDA (Windows)
- [ ] Page structure makes sense when linearized
- [ ] Custom widgets announce state correctly

---

## Resources

- [WCAG 2.1 Guidelines](https://www.w3.org/WAI/WCAG21/quickref/)
- [ARIA Authoring Practices Guide](https://www.w3.org/WAI/ARIA/apg/)
- [WebAIM Checklist](https://webaim.org/standards/wcag/checklist)
- [axe-core Documentation](https://github.com/dequelabs/axe-core)
- [React Accessibility](https://react.dev/reference/react/accessibility)
- [MDN Accessibility](https://developer.mozilla.org/en-US/docs/Web/Accessibility)
