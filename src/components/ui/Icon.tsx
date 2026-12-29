import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Brain,
  ChevronRight,
  Clock,
  Code2,
  CornerDownLeft,
  Cpu,
  Database,
  Feather,
  FileText,
  Folder,
  GitBranch,
  Globe,
  Hash,
  Layers,
  Mail,
  Menu,
  Moon,
  Palette,
  Rocket,
  Rss,
  Search,
  Sparkles,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import type { LucideProps } from 'lucide-react';

const iconMap = {
  'arrow-left': ArrowLeft,
  'arrow-right': ArrowRight,
  'arrow-up': ArrowUp,
  'arrow-up-right': ArrowUpRight,
  'book-open': BookOpen,
  'brain': Brain,
  'chevron-right': ChevronRight,
  'clock': Clock,
  'code': Code2,
  'corner-down-left': CornerDownLeft,
  'cpu': Cpu,
  'database': Database,
  'feather': Feather,
  'file-text': FileText,
  'folder': Folder,
  'github': GitBranch,
  'globe': Globe,
  'hash': Hash,
  'layers': Layers,
  'mail': Mail,
  'menu': Menu,
  'moon': Moon,
  'palette': Palette,
  'rocket': Rocket,
  'rss': Rss,
  'search': Search,
  'sparkles': Sparkles,
  'sun': Sun,
  'terminal': Terminal,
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
