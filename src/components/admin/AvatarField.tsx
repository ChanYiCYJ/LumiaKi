import MediaField from '@/components/media/MediaField';

export function accountInitials(name: string, email?: string): string {
  const source = name.trim() || email?.trim() || 'U';
  const first = source.match(/[\p{L}\p{N}]/u)?.[0] ?? source[0] ?? 'U';
  return first.toUpperCase();
}

interface AvatarFieldProps {
  avatarUrl: string;
  name: string;
  email?: string;
  csrfToken: string;
  canUpload: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
}

/**
 * Account avatar field. Delegates to the shared MediaField so choosing or
 * uploading an avatar always goes through the unified media library.
 */
export default function AvatarField({
  avatarUrl,
  name,
  email,
  csrfToken,
  canUpload,
  disabled = false,
  onChange,
}: AvatarFieldProps) {
  return (
    <MediaField
      accept={['image']}
      canWrite={canUpload}
      csrfToken={csrfToken}
      disabled={disabled}
      fallbackText={accountInitials(name, email)}
      onChange={onChange}
      pickerTitle="选择头像"
      value={avatarUrl}
      variant="avatar"
    />
  );
}
