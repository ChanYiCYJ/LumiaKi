import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  ChevronRight,
  Clock,
  CornerDownLeft,
  FileText,
  Folder,
  GitBranch,
  Hash,
  Mail,
  Menu,
  Moon,
  Rss,
  Search,
  Sun,
  X,
} from 'lucide-react';
import type { LucideProps } from 'lucide-react';

const iconMap = {
  'arrow-left': ArrowLeft,
  'arrow-right': ArrowRight,
  'arrow-up': ArrowUp,
  'arrow-up-right': ArrowUpRight,
  'chevron-right': ChevronRight,
  'clock': Clock,
  'corner-down-left': CornerDownLeft,
  'file-text': FileText,
  'folder': Folder,
  'github': GitBranch,
  'hash': Hash,
  'mail': Mail,
  'menu': Menu,
  'moon': Moon,
  'rss': Rss,
  'search': Search,
  'sun': Sun,
  'x': X,
} as const;

export type IconName = keyof typeof iconMap;

interface IconProps extends Omit<LucideProps, 'name'> {
  name: IconName;
  label?: string;
}

export function Icon({ name, label, size = 16, strokeWidth = 1.7, ...props }: IconProps) {
  const Component = iconMap[name];
  return (
    <Component
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? 'img' : undefined}
      size={size}
      strokeWidth={strokeWidth}
      {...props}
    />
  );
}
