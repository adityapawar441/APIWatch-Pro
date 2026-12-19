import {
  Activity,
  BarChart3,
  BellRing,
  FileText,
  Globe,
  History,
  LayoutDashboard,
  Settings,
  ShieldCheck,
  TriangleAlert,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { Permission } from '../types/auth';

export interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
  description: string;
  permission?: Permission;
  badge?: string;
}

export interface NavSection {
  title: string;
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    title: 'Main',
    items: [
      {
        label: 'Overview',
        to: '/dashboard',
        icon: LayoutDashboard,
        description: 'Workspace health summary and metrics',
        permission: 'workspace:read',
      },
      {
        label: 'API Monitors',
        to: '/monitors',
        icon: Activity,
        description: 'Endpoint uptime checks and schedules',
        permission: 'monitor:read',
      },
      {
        label: 'Analytics',
        to: '/analytics',
        icon: BarChart3,
        description: 'Latency trends and performance analytics',
        permission: 'analytics:read',
      },
      {
        label: 'Incidents',
        to: '/incidents',
        icon: TriangleAlert,
        description: 'Active outages, timelines, and resolution',
        permission: 'incident:read',
      },
    ],
  },
  {
    title: 'Management',
    items: [
      {
        label: 'Alert Rules',
        to: '/alerts',
        icon: BellRing,
        description: 'Notification policies and thresholds',
        permission: 'monitor:read',
      },
      {
        label: 'Reports',
        to: '/reports',
        icon: FileText,
        description: 'Downloadable uptime and SLA exports',
        permission: 'analytics:read',
      },
      {
        label: 'SSL Certificates',
        to: '/ssl',
        icon: ShieldCheck,
        description: 'TLS expiry and certificate monitoring',
        permission: 'monitor:read',
      },
      {
        label: 'Status Pages',
        to: '/status-pages',
        icon: Globe,
        description: 'Customer-facing public status pages',
        permission: 'status_page:read',
      },
    ],
  },
  {
    title: 'Workspace',
    items: [
      {
        label: 'Team Members',
        to: '/team',
        icon: Users,
        description: 'Roles, invitations, and access control',
        permission: 'member:read',
      },
      {
        label: 'Audit Logs',
        to: '/audit-logs',
        icon: History,
        description: 'Security trail of workspace actions',
        permission: 'workspace:update',
      },
      {
        label: 'Settings',
        to: '/settings',
        icon: Settings,
        description: 'Workspace, profile, and theme preferences',
        permission: 'workspace:read',
      },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItem[] = NAV_SECTIONS.flatMap((section) => section.items);

export function findNavItemByPath(pathname: string): NavItem | undefined {
  return ALL_NAV_ITEMS.find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));
}
