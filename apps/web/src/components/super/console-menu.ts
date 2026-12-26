/** The owner console's menu: what the owner uses, and what only a developer needs. */
import {
  Bug, ChartNoAxesCombined, Cpu, FileText, Gauge, LayoutDashboard, MonitorUp, PackageCheck, PlugZap, Siren, Trophy, Users, Wrench,
  type LucideIcon,
} from 'lucide-react';

export interface ConsoleMenuEntry {
  /** Also the key of the label: `ownerShell.nav.<key>`. */
  key: 'overview' | 'customers' | 'invoices' | 'profit' | 'playerUpdates' | 'fieldBuilds' | 'bugs' | 'ai'
    | 'platformTools' | 'efficiency' | 'simulator' | 'testIntegrations' | 'emergencyDrill';
  href: string;
  icon: LucideIcon;
}

/** The first four are the phone's tabs. */
export const OWNER_MENU: ConsoleMenuEntry[] = [
  { key: 'overview', href: '/super', icon: LayoutDashboard },
  { key: 'customers', href: '/super/customers', icon: Users },
  { key: 'invoices', href: '/super/invoices', icon: FileText },
  { key: 'profit', href: '/super/profit', icon: ChartNoAxesCombined },
  { key: 'playerUpdates', href: '/super/player-updates', icon: MonitorUp },
  { key: 'fieldBuilds', href: '/super/field-builds', icon: PackageCheck },
  { key: 'bugs', href: '/super/bugs', icon: Bug },
  { key: 'ai', href: '/super/ai', icon: Cpu },
];

export const DEVELOPER_MENU: ConsoleMenuEntry[] = [
  { key: 'platformTools', href: '/super?tools=1#platform-tools', icon: Wrench },
  { key: 'efficiency', href: '/super/efficiency', icon: Gauge },
  { key: 'simulator', href: '/super/cts-simulator', icon: Trophy },
  { key: 'testIntegrations', href: '/super/test-integrations', icon: PlugZap },
  { key: 'emergencyDrill', href: '/super/emergency-drill', icon: Siren },
];

/** The folded section on the overview; it listens for this while it is already on screen. */
export const OPEN_PLATFORM_TOOLS = 'venueos-open-platform-tools';

/** Platform tools is a section of the overview, not a page, so it is never "the current page". */
export function isCurrentPage(entry: ConsoleMenuEntry, pathname: string): boolean {
  if (entry.href.includes('?')) return false;
  return entry.href === '/super' ? pathname === '/super' : pathname === entry.href || pathname.startsWith(`${entry.href}/`);
}
