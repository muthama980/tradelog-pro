'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LayoutDashboard, BookOpen, BarChart3, Brain, Plug, Settings, LogOut, X, Flag, HelpCircle, Library, Shield, Users, ChevronDown, ChevronRight, Bell, Link2, UserPlus, Radar } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useEffect, useState } from 'react';

interface Props {
  isOpen: boolean;
  onClose: () => void;
}

const NAV = [
  { href: '/dashboard',             label: 'Overview',     icon: LayoutDashboard, tour: 'overview' },
  { href: '/dashboard/journal',     label: 'Journal',      icon: BookOpen,        tour: 'journal' },
  { href: '/dashboard/playbook',    label: 'Playbook',     icon: Library,         tour: 'playbook' },
  { href: '/dashboard/connections', label: 'Connections',  icon: Plug,            tour: 'connections' },
  { href: '/dashboard/analytics',   label: 'Analytics',    icon: BarChart3,       tour: 'analytics' },
  { href: '/dashboard/coach',       label: 'AI Coach',     icon: Brain,           tour: 'coach' },
  { href: '/dashboard/referrals',   label: 'Referrals',    icon: Users,           tour: 'referrals' },
];

const PLAN_LABELS: Record<string, string> = {
  trial:     'Free Trial',
  core:      'Core Plan',
  pro:       'Pro Plan',
  prop:      'Elite Plan',
  cancelled: 'Plan Expired',
};

export default function DashboardSidebar({ isOpen, onClose }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const supabase = createClient();
  const [plan, setPlan] = useState<string | null>(null);
  const [planIntent, setPlanIntent] = useState<string>('pro');
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) return;
      supabase.from('profiles').select('plan, plan_intent, is_admin').eq('id', user.id).single().then(({ data }) => {
        if (data?.plan) setPlan(data.plan);
        if (data?.plan_intent) setPlanIntent(data.plan_intent);
        if (data?.is_admin) setIsAdmin(true);
      });
    });
  }, []);

  // Auto-expand admin section when on an admin route
  useEffect(() => {
    if (pathname.startsWith('/dashboard/admin')) setAdminOpen(true);
  }, [pathname]);

  async function signOut() {
    await supabase.auth.signOut();
    router.push('/');
    router.refresh();
  }

  const sidebarContent = (
    <aside className="w-[220px] h-full bg-bg flex flex-col border-r border-border">
      <div className="flex-1 overflow-y-auto sidebar-scroll">
        <div className="px-4 py-3.5 border-b border-border flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="w-7 h-7 bg-yellow rounded flex items-center justify-center">
              <span className="font-mono text-[9px] font-black text-bg tracking-[-0.05em]">TLP</span>
            </div>
            <span className="font-semibold text-base text-text">TradeLog</span>
          </Link>
          {/* X button — mobile only */}
          <button
            onClick={onClose}
            className="lg:hidden p-1.5 rounded-lg text-text-muted hover:text-text hover:bg-bg-elevated transition-colors"
            aria-label="Close menu"
          >
            <X size={18} strokeWidth={1.7} />
          </button>
        </div>

        <p className="px-4 pt-5 pb-2 text-2xs font-medium text-text-muted uppercase tracking-widest">Trading</p>
        <nav className="px-2 space-y-0.5" data-tour="sidebar">
          {NAV.map((item) => {
            const Icon   = item.icon;
            const active = pathname === item.href || pathname.startsWith(item.href + '/');
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onClose}
                data-tour={item.tour}
                className={`flex items-center gap-3 px-4 py-2.5 text-sm transition-colors relative ${
                  active
                    ? 'text-yellow bg-yellow-bg border-l-2 border-yellow'
                    : 'text-text-muted hover:text-text hover:bg-elevated'
                }`}
              >
                <Icon size={15} strokeWidth={1.7} />
                <span className="flex-1">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <p className="px-4 pt-5 pb-2 text-2xs font-medium text-text-muted uppercase tracking-widest">Account</p>
        <div className="px-2 space-y-0.5">
        {plan && (
          <div className="px-4 py-2 mb-1">
            <span className={`font-mono text-[10px] tracking-widest uppercase ${
              plan === 'cancelled' ? 'text-signal-red' : plan === 'trial' ? 'text-text-muted' : 'text-yellow'
            }`}>
              {plan === 'trial'
                ? `Trial · ${planIntent === 'core' ? 'Core' : 'Pro'}`
                : (PLAN_LABELS[plan] ?? plan)}
            </span>
          </div>
        )}
        <Link
          href="/dashboard/help"
          onClick={onClose}
          className={`flex items-center gap-3 px-4 py-2.5 text-sm transition-colors ${
            pathname === '/dashboard/help'
              ? 'text-yellow bg-yellow-bg border-l-2 border-yellow'
              : 'text-text-muted hover:text-text hover:bg-elevated'
          }`}
        >
          <HelpCircle size={15} strokeWidth={1.7} />
          Help
        </Link>
        <Link
          href="/dashboard/settings"
          onClick={onClose}
          className={`flex items-center gap-3 px-4 py-2.5 text-sm transition-colors ${
            pathname === '/dashboard/settings'
              ? 'text-yellow bg-yellow-bg border-l-2 border-yellow'
              : 'text-text-muted hover:text-text hover:bg-elevated'
          }`}
        >
          <Settings size={15} strokeWidth={1.7} />
          Settings
        </Link>
        <Link
          href="/dashboard/feedback"
          onClick={onClose}
          className={`flex items-center gap-3 px-4 py-2.5 text-sm transition-colors ${
            pathname === '/dashboard/feedback'
              ? 'text-yellow bg-yellow-bg border-l-2 border-yellow'
              : 'text-text-muted hover:text-text hover:bg-elevated'
          }`}
        >
          <Flag size={15} strokeWidth={1.7} />
          Report Issue
        </Link>
        {isAdmin && (
          <div>
            <p className="px-4 pt-4 pb-2 text-2xs font-medium text-text-muted uppercase tracking-widest">Admin</p>
            <button
              onClick={() => setAdminOpen(v => !v)}
              className={`w-full flex items-center gap-3 px-4 py-2.5 text-sm transition-colors ${
                pathname.startsWith('/dashboard/admin')
                  ? 'text-yellow bg-yellow-bg border-l-2 border-yellow'
                  : 'text-text-muted hover:text-text hover:bg-elevated'
              }`}
            >
              <Shield size={15} strokeWidth={1.7} />
              <span className="flex-1 text-left">Admin</span>
              {adminOpen
                ? <ChevronDown size={13} strokeWidth={1.7} />
                : <ChevronRight size={13} strokeWidth={1.7} />}
            </button>
            {(adminOpen || pathname.startsWith('/dashboard/admin')) && (
              <div className="ml-4 mt-0.5 space-y-0.5 border-l border-border/50 pl-3">
                {[
                  { href: '/dashboard/admin/notifications', label: 'Notifications', icon: Bell },
                  { href: '/dashboard/admin/referrals',    label: 'Referrals',     icon: Link2 },
                  { href: '/dashboard/admin/affiliates',   label: 'Affiliates',    icon: UserPlus },
                  { href: '/dashboard/admin/trades',       label: 'Trades',        icon: BarChart3 },
                  { href: '/dashboard/admin/scanner',      label: 'Scanner',       icon: Radar },
                ].map(item => {
                  const Icon   = item.icon;
                  const active = pathname === item.href || pathname.startsWith(item.href + '/');
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={onClose}
                      className={`flex items-center gap-2.5 px-4 py-2 text-sm transition-colors ${
                        active
                          ? 'text-yellow bg-yellow-bg'
                          : 'text-text-muted hover:text-text hover:bg-elevated'
                      }`}
                    >
                      <Icon size={13} strokeWidth={1.7} />
                      {item.label}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        )}
        <button
          onClick={signOut}
          className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-text-muted hover:text-red hover:bg-elevated transition-colors"
        >
          <LogOut size={15} strokeWidth={1.7} />
          Sign out
        </button>
        </div>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop: static sidebar, always visible */}
      <div className="hidden lg:flex h-screen sticky top-0 shrink-0">
        {sidebarContent}
      </div>

      {/* Mobile: fixed overlay with backdrop, slide in from left */}
      <div className="lg:hidden">
        {/* Backdrop */}
        {isOpen && (
          <div
            className="fixed inset-0 z-40 bg-black/60"
            onClick={onClose}
            aria-hidden="true"
          />
        )}
        {/* Sidebar panel */}
        <div
          className={`fixed inset-y-0 left-0 z-50 transition-transform duration-300 ease-in-out ${
            isOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {sidebarContent}
        </div>
      </div>
    </>
  );
}
