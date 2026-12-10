"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  FolderTree,
  Gift,
  Home,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Menu,
  MessageSquareQuote,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Store,
  Tag,
  TicketPercent,
  Truck,
  Users,
  Wallet,
  X,
} from "lucide-react";
import AdminThemeSwitcher from "@/components/admin/AdminThemeSwitcher";
import AdminNotificationCenter from "@/components/admin/AdminNotificationCenter";
import { useAuth } from "@/components/auth/AuthProvider";
import { FEATURE_CONTROL_DEFINITIONS } from "@/lib/feature-controls-definitions";

type BadgeKey = "partners" | "pricing" | "orders" | "refunds";

type NavItem = {
  href: string;
  matchPath: string;
  label: string;
  section: string;
  icon: typeof LayoutDashboard;
  exact?: boolean;
  badgeKey?: BadgeKey;
};

type NavGroup = {
  id: string;
  title: string;
  items: NavItem[];
};

const NAV_GROUPS: NavGroup[] = [
  {
    id: "overview",
    title: "Overview",
    items: [
      {
        href: "/admin",
        matchPath: "/admin",
        label: "Command Center",
        section: "Overview",
        icon: LayoutDashboard,
        exact: true,
      },
      {
        href: "/admin/control-center",
        matchPath: "/admin/control-center",
        label: "Control Center",
        section: "Overview",
        icon: SlidersHorizontal,
      },
    ],
  },
  {
    id: "marketplace",
    title: "Partners & Pricing",
    items: [
      {
        href: "/admin/partners",
        matchPath: "/admin/partners",
        label: "Partners & KYC",
        section: "Partners & Pricing",
        icon: Store,
        badgeKey: "partners",
      },
      {
        href: "/admin/pricing",
        matchPath: "/admin/pricing",
        label: "Price Reviews",
        section: "Partners & Pricing",
        icon: Tag,
        badgeKey: "pricing",
      },
      {
        href: "/admin/partners?tab=settlements",
        matchPath: "/admin/partners?tab=settlements",
        label: "Settlements",
        section: "Partners & Pricing",
        icon: Wallet,
      },
    ],
  },
  {
    id: "commerce",
    title: "Commerce & Catalog",
    items: [
      {
        href: "/admin/orders",
        matchPath: "/admin/orders",
        label: "Orders",
        section: "Commerce & Catalog",
        icon: ShoppingBag,
        badgeKey: "orders",
      },
      {
        href: "/admin/products",
        matchPath: "/admin/products",
        label: "Products",
        section: "Commerce & Catalog",
        icon: Package,
      },
      {
        href: "/admin/categories",
        matchPath: "/admin/categories",
        label: "Categories",
        section: "Commerce & Catalog",
        icon: FolderTree,
      },
      {
        href: "/admin/coupons",
        matchPath: "/admin/coupons",
        label: "Coupons",
        section: "Commerce & Catalog",
        icon: TicketPercent,
      },
      {
        href: "/admin/offers",
        matchPath: "/admin/offers",
        label: "Offers",
        section: "Commerce & Catalog",
        icon: Sparkles,
      },
      {
        href: "/admin/referrals",
        matchPath: "/admin/referrals",
        label: "Referrals & Wallet",
        section: "Commerce & Catalog",
        icon: Gift,
      },
      {
        href: "/admin/homepage",
        matchPath: "/admin/homepage",
        label: "Homepage CMS",
        section: "Commerce & Catalog",
        icon: Home,
      },
      {
        href: "/admin/reviews",
        matchPath: "/admin/reviews",
        label: "Reviews",
        section: "Commerce & Catalog",
        icon: MessageSquareQuote,
      },
      {
        href: "/admin/customers",
        matchPath: "/admin/customers",
        label: "Customers",
        section: "Commerce & Catalog",
        icon: Users,
      },
      {
        href: "/admin/support",
        matchPath: "/admin/support",
        label: "Support Tickets",
        section: "Commerce & Catalog",
        icon: LifeBuoy,
      },
    ],
  },
  {
    id: "finance",
    title: "Finance & Logistics",
    items: [
      {
        href: "/admin/refunds",
        matchPath: "/admin/refunds",
        label: "Refunds",
        section: "Finance & Logistics",
        icon: RotateCcw,
        badgeKey: "refunds",
      },
      {
        href: "/admin/shipping",
        matchPath: "/admin/shipping",
        label: "Shipping",
        section: "Finance & Logistics",
        icon: Truck,
      },
      {
        href: "/admin/reports",
        matchPath: "/admin/reports",
        label: "Financial Reports",
        section: "Finance & Logistics",
        icon: BarChart3,
      },
    ],
  },
  {
    id: "governance",
    title: "Governance & Security",
    items: [
      {
        href: "/admin?tab=audit",
        matchPath: "/admin?tab=audit",
        label: "Audit Logs",
        section: "Governance & Security",
        icon: FileText,
      },
      {
        href: "/admin/settings",
        matchPath: "/admin/settings",
        label: "Security Settings",
        section: "Governance & Security",
        icon: Settings,
      },
    ],
  },
];

const ALL_NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((group) => group.items);

const QUICK_ACTIONS = [
  {
    label: "Platform Feature Switches",
    sublabel: "Manage all 46 ON/OFF controls",
    href: "/admin/control-center",
    icon: SlidersHorizontal,
  },
  {
    label: "Review Partner Applications",
    sublabel: "KYC documents & approvals",
    href: "/admin/partners",
    icon: Store,
  },
  {
    label: "Manage Live Orders",
    sublabel: "Dispatch, tracking & acceptance",
    href: "/admin/orders",
    icon: ShoppingBag,
  },
  {
    label: "Add / Edit Products",
    sublabel: "Catalog & stock inventory",
    href: "/admin/products",
    icon: Package,
  },
  {
    label: "Create Promo Coupon",
    sublabel: "Discounts & checkout codes",
    href: "/admin/coupons",
    icon: TicketPercent,
  },
  {
    label: "Manage Referral Programme",
    sublabel: "Rewards wallet, limits & accounting",
    href: "/admin/referrals",
    icon: Gift,
  },
  {
    label: "Inspect Audit & Security Logs",
    sublabel: "Recent admin & partner events",
    href: "/admin?tab=audit",
    icon: ShieldCheck,
  },
];

const SIDEBAR_COLLAPSE_KEY = "swamy_admin_sidebar_collapsed";
const RECENT_PAGES_KEY = "swamy_admin_recent_pages";

type RecentPage = {
  href: string;
  label: string;
};

type AdminNavBarProps = {
  children?: ReactNode;
};

export default function AdminNavBar({ children }: AdminNavBarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, profile, logout } = useAuth();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [quickActionOpen, setQuickActionOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [recentPages, setRecentPages] = useState<RecentPage[]>([]);
  const [badges, setBadges] = useState<Record<BadgeKey, number>>({
    partners: 0,
    pricing: 0,
    orders: 0,
    refunds: 0,
  });

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const quickActionRef = useRef<HTMLDivElement | null>(null);
  const accountRef = useRef<HTMLDivElement | null>(null);

  // Hydrate persisted sidebar preference & recent pages after mount
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        if (window.localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === "1") {
          setCollapsed(true);
        }
        const rawRecent = window.localStorage.getItem(RECENT_PAGES_KEY);
        if (rawRecent) {
          const parsed = JSON.parse(rawRecent) as RecentPage[];
          if (Array.isArray(parsed)) {
            setRecentPages(parsed.slice(0, 4));
          }
        }
      } catch {
        // Ignore storage restrictions
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const activeNavItem = useMemo(() => {
    if (!pathname) return ALL_NAV_ITEMS[0];
    const direct = ALL_NAV_ITEMS.find((item) =>
      item.exact
        ? pathname === item.matchPath
        : !item.matchPath.includes("?") &&
          (pathname === item.matchPath || pathname.startsWith(`${item.matchPath}/`))
    );
    return direct || ALL_NAV_ITEMS[0];
  }, [pathname]);

  // Track recent visited Admin pages cleanly
  useEffect(() => {
    if (!pathname || !activeNavItem) return;
    const timer = window.setTimeout(() => {
      setRecentPages((prev) => {
        const entry: RecentPage = {
          href: activeNavItem.href,
          label: activeNavItem.label,
        };
        const next = [entry, ...prev.filter((p) => p.href !== entry.href)].slice(0, 4);
        try {
          window.localStorage.setItem(RECENT_PAGES_KEY, JSON.stringify(next));
        } catch {
          // Ignore
        }
        return next;
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pathname, activeNavItem]);

  // Global keyboard shortcuts: Cmd/Ctrl+K opens Global Search; Escape closes menus
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setSearchOpen(false);
        setQuickActionOpen(false);
        setAccountOpen(false);
        setMobileOpen(false);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!searchOpen) return;
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [searchOpen]);

  // Close popovers on outside click
  useEffect(() => {
    function onClick(e: MouseEvent) {
      const target = e.target as Node;
      if (quickActionRef.current && !quickActionRef.current.contains(target)) {
        setQuickActionOpen(false);
      }
      if (accountRef.current && !accountRef.current.contains(target)) {
        setAccountOpen(false);
      }
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const toggleCollapse = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSE_KEY, next ? "1" : "0");
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const handleCountsLoaded = useCallback(
    (counts: {
      pendingPartners: number;
      pendingProducts: number;
      pendingPriceReviews: number;
      unshippedPaidOrders: number;
      openRefunds: number;
    }) => {
      setBadges({
        partners: (counts.pendingPartners || 0) + (counts.pendingProducts || 0),
        pricing: counts.pendingPriceReviews || 0,
        orders: counts.unshippedPaidOrders || 0,
        refunds: counts.openRefunds || 0,
      });
    },
    []
  );

  async function handleSignOut() {
    setMobileOpen(false);
    setAccountOpen(false);
    await logout();
    router.replace("/login");
  }

  // Global search results across all 17 pages + all 46 feature switches
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matchingPages = ALL_NAV_ITEMS.filter((item) =>
      !q
        ? true
        : item.label.toLowerCase().includes(q) ||
          item.section.toLowerCase().includes(q) ||
          item.href.toLowerCase().includes(q)
    ).slice(0, q ? 8 : 6);

    const matchingSwitches = q
      ? FEATURE_CONTROL_DEFINITIONS.filter(
          (sw) =>
            sw.label.toLowerCase().includes(q) ||
            sw.control_key.toLowerCase().includes(q) ||
            sw.description.toLowerCase().includes(q)
        ).slice(0, 6)
      : [];

    return { matchingPages, matchingSwitches };
  }, [searchQuery]);

  const adminName = profile?.full_name?.trim() || "Swamy Foods Admin";
  const adminEmail = user?.email || "Admin Session";
  const initials = adminName
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const renderSidebarLinks = (isMobile: boolean) => (
    <div className="flex-1 overflow-y-auto px-3 py-4">
      <div className="space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.id}>
            {(!collapsed || isMobile) && (
              <p className="mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-emerald-200/55">
                {group.title}
              </p>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = item.exact
                  ? pathname === item.matchPath
                  : !item.matchPath.includes("?") &&
                    (pathname === item.matchPath ||
                      pathname?.startsWith(`${item.matchPath}/`));
                const badgeCount = item.badgeKey ? badges[item.badgeKey] : 0;

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    title={collapsed && !isMobile ? item.label : undefined}
                    onClick={() => {
                      if (isMobile) setMobileOpen(false);
                    }}
                    className={`group flex min-h-[40px] items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${
                      active
                        ? "bg-[#f4bd45] font-semibold text-[#131006]"
                        : "text-emerald-100/80 hover:bg-white/[0.07] hover:text-white"
                    } ${collapsed && !isMobile ? "justify-center px-2" : ""}`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active
                            ? "text-[#131006]"
                            : "text-emerald-300/75 group-hover:text-[#f4bd45]"
                        }`}
                        aria-hidden="true"
                      />
                      {(!collapsed || isMobile) && (
                        <span className="truncate whitespace-nowrap">{item.label}</span>
                      )}
                    </span>

                    {badgeCount > 0 && (!collapsed || isMobile) && (
                      <span
                        className={`tabular-nums shrink-0 text-[11px] font-bold ${
                          active ? "text-[#064531]" : "text-[#f4bd45]"
                        }`}
                      >
                        {badgeCount}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Recent Pages Quick Jump */}
      {(!collapsed || isMobile) && recentPages.length > 1 && (
        <div className="mt-6 border-t border-white/10 pt-4">
          <p className="mb-1.5 flex items-center gap-1.5 px-2.5 text-[11px] font-semibold text-emerald-200/55">
            <Clock className="h-3 w-3" aria-hidden="true" />
            Recent Pages
          </p>
          <div className="space-y-0.5">
            {recentPages.map((rp) => (
              <Link
                key={rp.href}
                href={rp.href}
                onClick={() => {
                  if (isMobile) setMobileOpen(false);
                }}
                className="block truncate rounded-md px-2.5 py-1.5 text-xs text-emerald-100/70 transition hover:bg-white/[0.06] hover:text-white"
              >
                {rp.label}
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex min-h-screen w-full overflow-x-clip bg-[#f6f4ee] text-[#11211a] dark:bg-[#07130f] dark:text-[#eef3ef]">
      {/* Desktop Left Sidebar */}
      <aside
        aria-label="Admin Navigation Sidebar"
        className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-emerald-950/30 bg-[#061c14] text-white transition-[width] duration-200 lg:flex dark:border-emerald-900/50 ${
          collapsed ? "w-[72px]" : "w-64"
        }`}
      >
        {/* Brand Header */}
        <div className="flex h-16 items-center justify-between border-b border-white/10 px-3.5">
          <Link
            href="/admin"
            className="flex min-w-0 items-center gap-2.5 overflow-hidden"
          >
            <span className="relative h-9 w-9 shrink-0 overflow-hidden rounded-full border border-[#f4bd45]/75 bg-[#08291d]">
              <Image
                src="/swamy-foods-logo.png"
                alt="SWAMY FOODS"
                fill
                sizes="36px"
                referrerPolicy="no-referrer"
                className="object-cover"
              />
            </span>
            {!collapsed && (
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-sm font-extrabold tracking-[0.1em] text-[#fff6e3]">
                  SWAMY FOODS
                </span>
                <span className="block truncate text-[11px] font-medium text-[#f4bd45]/90">
                  Command Center
                </span>
              </span>
            )}
          </Link>

          {!collapsed && (
            <button
              type="button"
              onClick={toggleCollapse}
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-emerald-200/75 transition hover:bg-white/10 hover:text-white"
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {renderSidebarLinks(false)}

        {/* Sidebar Footer */}
        <div className="border-t border-white/10 p-3">
          {collapsed ? (
            <button
              type="button"
              onClick={toggleCollapse}
              title="Expand sidebar"
              aria-label="Expand sidebar"
              className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg text-emerald-200/80 transition hover:bg-white/10 hover:text-white"
            >
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <Link
                href="/"
                className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-3 py-2 text-xs font-semibold text-emerald-50 transition hover:bg-white/15"
              >
                <span>Storefront</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                title="Sign out"
                aria-label="Sign out"
                className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-amber-300/30 bg-[#f4bd45]/15 px-2.5 text-[#f4bd45] transition hover:bg-[#f4bd45] hover:text-[#141006]"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Mobile / Tablet Slide-Out Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Admin Navigation Drawer"
        >
          <button
            type="button"
            aria-label="Close navigation drawer"
            onClick={() => setMobileOpen(false)}
            className="fixed inset-0 bg-black/60 backdrop-blur-[1px]"
          />
          <aside className="relative z-10 flex h-full w-[280px] max-w-[85vw] flex-col bg-[#061c14] text-white shadow-2xl">
            <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
              <Link
                href="/admin"
                onClick={() => setMobileOpen(false)}
                className="flex items-center gap-2.5"
              >
                <span className="relative h-8 w-8 shrink-0 overflow-hidden rounded-full border border-[#f4bd45]/75">
                  <Image
                    src="/swamy-foods-logo.png"
                    alt="SWAMY FOODS"
                    fill
                    sizes="32px"
                    referrerPolicy="no-referrer"
                    className="object-cover"
                  />
                </span>
                <span className="leading-tight">
                  <span className="block text-sm font-extrabold tracking-[0.1em] text-[#fff6e3]">
                    SWAMY FOODS
                  </span>
                  <span className="block text-[11px] font-medium text-[#f4bd45]">
                    Command Center
                  </span>
                </span>
              </Link>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-emerald-100 hover:bg-white/10"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {renderSidebarLinks(true)}

            <div className="border-t border-white/10 p-3 space-y-2">
              <AdminThemeSwitcher variant="drawer" />
              <Link
                href="/"
                onClick={() => setMobileOpen(false)}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/[0.06] px-3 py-2 text-xs font-semibold text-white"
              >
                Open Live Storefront
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#f4bd45] px-3 py-2 text-xs font-bold text-[#141006]"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Enterprise Workspace Header */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-stone-200/90 bg-white/95 px-3 backdrop-blur sm:px-6 dark:border-emerald-900/50 dark:bg-[#091b14]/95">
          {/* Left: Mobile Menu + Breadcrumbs */}
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open admin navigation"
              aria-expanded={mobileOpen}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-stone-200 bg-stone-50 text-[#064531] transition hover:bg-stone-100 lg:hidden dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-[#f4bd45]"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-xs">
              <Link
                href="/admin"
                className="hidden whitespace-nowrap font-medium text-stone-500 transition hover:text-[#064531] sm:inline dark:text-emerald-200/65 dark:hover:text-white"
              >
                Admin
              </Link>
              <ChevronRight
                className="hidden h-3.5 w-3.5 shrink-0 text-stone-400 sm:inline dark:text-emerald-200/40"
                aria-hidden="true"
              />
              <span className="hidden whitespace-nowrap text-stone-500 md:inline dark:text-emerald-200/65">
                {activeNavItem.section}
              </span>
              <ChevronRight
                className="hidden h-3.5 w-3.5 shrink-0 text-stone-400 md:inline dark:text-emerald-200/40"
                aria-hidden="true"
              />
              <span className="truncate font-semibold text-[#064531] dark:text-[#fff3dc]">
                {activeNavItem.label}
              </span>
            </nav>
          </div>

          {/* Center: Global Search Trigger */}
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="hidden h-10 w-full max-w-md items-center justify-between gap-2 rounded-lg border border-stone-200 bg-stone-50/90 px-3 text-left text-xs text-stone-500 transition hover:border-[#064531]/40 hover:bg-white md:flex dark:border-emerald-900/70 dark:bg-[#0d241b] dark:text-emerald-200/70 dark:hover:border-[#f4bd45]/50"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Search Admin pages &amp; 46 feature switches...</span>
            </span>
            <kbd className="shrink-0 rounded border border-stone-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-stone-500 dark:border-emerald-800 dark:bg-[#071812] dark:text-emerald-200/75">
              Ctrl K
            </kbd>
          </button>

          {/* Right: Quick Action, Search (mobile), Notification Bell, Theme, Account Menu */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Open global admin search"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-stone-200 bg-stone-50 text-[#064531] transition hover:bg-stone-100 md:hidden dark:border-emerald-800/70 dark:bg-[#0d241b] dark:text-emerald-100"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
            </button>

            {/* Quick Action Menu */}
            <div ref={quickActionRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setQuickActionOpen((v) => !v);
                  setAccountOpen(false);
                }}
                aria-expanded={quickActionOpen}
                className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#064531] px-3 text-xs font-semibold text-white transition hover:bg-[#085c41] dark:bg-[#f4bd45] dark:text-[#141006] dark:hover:bg-[#ffd066]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Quick Action</span>
              </button>

              {quickActionOpen && (
                <div className="absolute right-0 mt-2 w-72 rounded-xl border border-stone-200 bg-white p-1.5 shadow-xl dark:border-emerald-800/80 dark:bg-[#0c2119]">
                  <p className="px-2.5 py-1.5 text-[11px] font-semibold text-stone-500 dark:text-emerald-200/65">
                    Jump to Admin Action
                  </p>
                  {QUICK_ACTIONS.map((action) => {
                    const Icon = action.icon;
                    return (
                      <Link
                        key={action.href}
                        href={action.href}
                        onClick={() => setQuickActionOpen(false)}
                        className="flex items-start gap-2.5 rounded-lg px-2.5 py-2 transition hover:bg-stone-100 dark:hover:bg-white/[0.07]"
                      >
                        <Icon
                          className="mt-0.5 h-4 w-4 shrink-0 text-[#064531] dark:text-[#f4bd45]"
                          aria-hidden="true"
                        />
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-[#11211a] dark:text-[#fff3dc]">
                            {action.label}
                          </span>
                          <span className="block text-[11px] text-stone-500 dark:text-emerald-200/65">
                            {action.sublabel}
                          </span>
                        </span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Live Notification Center */}
            <AdminNotificationCenter onCountsLoaded={handleCountsLoaded} />

            {/* Global Admin Theme Switcher */}
            <AdminThemeSwitcher variant="toolbar" />

            {/* Admin Account Menu */}
            <div ref={accountRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setAccountOpen((v) => !v);
                  setQuickActionOpen(false);
                }}
                aria-expanded={accountOpen}
                aria-label="Admin account menu"
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-stone-200 bg-stone-50 px-2 text-xs font-semibold text-[#11211a] transition hover:bg-stone-100 dark:border-emerald-800/70 dark:bg-[#0d241b] dark:text-[#fff3dc] dark:hover:bg-[#133126]"
              >
                <span className="grid h-7 w-7 place-items-center rounded-md bg-[#064531] text-[11px] font-bold text-[#f4bd45]">
                  {initials}
                </span>
                <ChevronDown className="hidden h-3.5 w-3.5 opacity-70 sm:inline" aria-hidden="true" />
              </button>

              {accountOpen && (
                <div className="absolute right-0 mt-2 w-60 rounded-xl border border-stone-200 bg-white p-2 shadow-xl dark:border-emerald-800/80 dark:bg-[#0c2119]">
                  <div className="border-b border-stone-100 px-2.5 pb-2.5 pt-1 dark:border-emerald-900/60">
                    <p className="truncate text-xs font-bold text-[#11211a] dark:text-[#fff3dc]">
                      {adminName}
                    </p>
                    <p className="truncate text-[11px] text-stone-500 dark:text-emerald-200/65">
                      {adminEmail}
                    </p>
                  </div>
                  <div className="mt-1.5 space-y-0.5">
                    <Link
                      href="/admin/settings"
                      onClick={() => setAccountOpen(false)}
                      className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#11211a] hover:bg-stone-100 dark:text-emerald-50 dark:hover:bg-white/[0.07]"
                    >
                      <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                      Security &amp; Store Settings
                    </Link>
                    <Link
                      href="/"
                      onClick={() => setAccountOpen(false)}
                      className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#11211a] hover:bg-stone-100 dark:text-emerald-50 dark:hover:bg-white/[0.07]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      View Storefront
                    </Link>
                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/50"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      Sign Out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Scrollable Page Viewport */}
        <div className="min-w-0 flex-1">{children}</div>
      </div>

      {/* Global Command Search Modal */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-16 backdrop-blur-[1px] sm:pt-24"
          role="dialog"
          aria-modal="true"
          aria-label="Global Admin Search"
          onClick={() => setSearchOpen(false)}
        >
          <div
            className="w-full max-w-xl overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xl dark:border-emerald-800/80 dark:bg-[#0c2119]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 border-b border-stone-200 px-4 py-3 dark:border-emerald-900/70">
              <Search className="h-4 w-4 shrink-0 text-stone-400" aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Admin pages, orders, partners, or any of the 46 switches..."
                className="w-full bg-transparent text-sm text-[#11211a] outline-none placeholder:text-stone-400 dark:text-[#fff3dc]"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Close search"
                className="rounded-md p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="max-h-[65vh] overflow-y-auto p-3">
              {searchResults.matchingPages.length > 0 && (
                <div>
                  <p className="px-2 pb-1.5 text-[11px] font-semibold text-stone-500 dark:text-emerald-200/60">
                    Admin Workspaces
                  </p>
                  <div className="space-y-0.5">
                    {searchResults.matchingPages.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.href}
                          type="button"
                          onClick={() => {
                            setSearchOpen(false);
                            setSearchQuery("");
                            router.push(item.href);
                          }}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition hover:bg-stone-100 dark:hover:bg-white/[0.07]"
                        >
                          <span className="flex items-center gap-2.5">
                            <Icon
                              className="h-4 w-4 text-[#064531] dark:text-[#f4bd45]"
                              aria-hidden="true"
                            />
                            <span className="font-semibold text-[#11211a] dark:text-[#fff3dc]">
                              {item.label}
                            </span>
                          </span>
                          <span className="text-[11px] text-stone-400">{item.section}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {searchResults.matchingSwitches.length > 0 && (
                <div className="mt-4">
                  <p className="px-2 pb-1.5 text-[11px] font-semibold text-stone-500 dark:text-emerald-200/60">
                    Feature Switches
                  </p>
                  <div className="space-y-0.5">
                    {searchResults.matchingSwitches.map((sw) => (
                      <button
                        key={sw.control_key}
                        type="button"
                        onClick={() => {
                          setSearchOpen(false);
                          setSearchQuery("");
                          router.push(
                            `/admin/control-center?q=${encodeURIComponent(sw.control_key)}`
                          );
                        }}
                        className="flex w-full items-start justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition hover:bg-stone-100 dark:hover:bg-white/[0.07]"
                      >
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-[#11211a] dark:text-[#fff3dc]">
                            {sw.label}
                          </span>
                          <span className="block truncate font-mono text-[11px] text-stone-500 dark:text-emerald-200/60">
                            {sw.control_key}
                          </span>
                        </span>
                        <span className="shrink-0 text-[11px] font-medium text-[#064531] dark:text-[#f4bd45]">
                          Control Center
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {searchResults.matchingPages.length === 0 &&
                searchResults.matchingSwitches.length === 0 && (
                  <p className="py-8 text-center text-xs text-stone-500 dark:text-emerald-200/60">
                    No matching Admin workspaces or feature switches for &ldquo;{searchQuery}&rdquo;.
                  </p>
                )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
