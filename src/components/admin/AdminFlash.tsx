import { useEffect, useState } from 'react';

/**
 * One-shot status message passed across a full reload (for example after a
 * batch delete). The session storage entry is consumed immediately and is only
 * UI feedback, never business data.
 */
export default function AdminFlash({
  storageKey = 'lumia-admin-posts-flash',
}: {
  storageKey?: string;
}) {
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    try {
      const value = sessionStorage.getItem(storageKey);
      if (value) {
        sessionStorage.removeItem(storageKey);
        setMessage(value);
      }
    } catch {
      // Storage can be unavailable in hardened browsers; skip the flash.
    }
  }, [storageKey]);

  if (!message) return null;

  return (
    <p aria-live="polite" className="admin-form-success admin-posts-flash" role="status">
      {message}
    </p>
  );
}
