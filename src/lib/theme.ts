export type OtterTheme = 'light' | 'dark';

const THEME_STORAGE_KEY = 'otterfy-theme';

export function getSavedTheme(): OtterTheme {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

/**
 * Switches between light (white & purple) and dark themes instantaneously
 * by suppressing CSS color/background transitions for a single paint frame.
 */
export function applyThemeInstant(nextTheme: OtterTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.add('otter-theme-switching');

  try {
    localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
  } catch {
    // ignore storage failures
  }

  root.setAttribute('data-theme', nextTheme);
  root.style.colorScheme = nextTheme;
  if (document.body) {
    document.body.style.backgroundColor = '';
    document.body.style.color = '';
  }

  // Force synchronous style flush before removing the transition suppressor
  void root.offsetHeight;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      root.classList.remove('otter-theme-switching');
    });
  });

  window.dispatchEvent(new Event('themechange'));
  window.dispatchEvent(new Event('storage'));
}
