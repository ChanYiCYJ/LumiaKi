import { Check, ChevronDown, Globe } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import {
  LOCALE_META,
  localeSwitchLocales,
  localizePath,
  type Locale,
} from '@/i18n/config';
import { getT } from '@/i18n';

interface LanguageSwitcherProps {
  locale: Locale;
  links?: Partial<Record<Locale, string>>;
  canonicalPath?: string;
  variant?: 'desktop' | 'mobile';
  className?: string;
}

/**
 * Collapsed-by-default language menu. The trigger shows only the active
 * language; the other locales stay hidden until the user opens the popover.
 */
export default function LanguageSwitcher({
  locale,
  links,
  canonicalPath = '/',
  variant = 'desktop',
  className = '',
}: LanguageSwitcherProps) {
  const t = getT(locale);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const targets = localeSwitchLocales(links).map((target) => ({
    locale: target,
    meta: LOCALE_META[target],
    href: links?.[target] ?? localizePath(canonicalPath, target),
    current: target === locale,
  }));
  const current = targets.find((target) => target.current) ?? targets[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (!(event.target instanceof Node)) return;
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // Handle the innermost popover first so Escape does not also dismiss
      // the mobile navigation panel underneath it.
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  // Hide the switcher only when the caller provides no usable targets.
  if (targets.length < 2 || !current) return null;

  return (
    <div
      className={['language-switcher', `language-switcher-${variant}`, className].filter(Boolean).join(' ')}
      onBlur={(event) => {
        if (!rootRef.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
      ref={rootRef}
    >
      <button
        aria-controls={menuId}
        aria-expanded={open}
        aria-label={`${t('common.switchLanguage')}: ${current.meta.label}`}
        className={`${variant === 'mobile' ? 'mobile-nav-tool' : 'icon-button'} language-switcher-trigger`}
        onClick={() => setOpen((value) => !value)}
        ref={triggerRef}
        type="button"
      >
        <Globe aria-hidden="true" size={variant === 'mobile' ? 16 : 14} strokeWidth={1.7} />
        <span className="language-switcher-current">{current.meta.shortLabel}</span>
        <ChevronDown
          aria-hidden="true"
          className="language-switcher-chevron"
          size={variant === 'mobile' ? 14 : 12}
          strokeWidth={1.8}
        />
      </button>
      {open && (
        <ul className="language-switcher-menu" id={menuId}>
          {targets.map((target) => (
            <li key={target.locale}>
              <a
                aria-current={target.current ? 'true' : undefined}
                aria-label={`${t('common.switchLanguage')}: ${target.meta.label}`}
                className={`language-switcher-item${target.current ? ' is-active' : ''}`}
                href={target.href}
                hrefLang={target.meta.htmlLang}
                lang={target.meta.htmlLang}
                onClick={() => setOpen(false)}
              >
                <span>{target.meta.label}</span>
                {target.current && (
                  <Check aria-hidden="true" className="language-switcher-check" size={14} strokeWidth={2} />
                )}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
