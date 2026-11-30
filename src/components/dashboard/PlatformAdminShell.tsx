import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  ChevronDown,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
  X,
} from "lucide-react";
import { useAccount, signOutEverything } from "@/lib/account";
import type {
  AdminNavItem,
  AlertBreakdownItem,
  GlobalSearchHit,
} from "./platform-admin.types";

function useAdminThemeMode() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem("sdz-theme");
    const isDark = stored === "dark";
    setDark(isDark);
    document.documentElement.classList.toggle("dark", isDark);
  }, []);

  function toggle() {
    setDark((prev) => {
      const next = !prev;
      localStorage.setItem("sdz-theme", next ? "dark" : "light");
      document.documentElement.classList.toggle("dark", next);
      return next;
    });
  }

  return { dark, toggle };
}

interface PlatformAdminShellProps {
  nav: AdminNavItem[];
  active: string;
  onChange: (key: string) => void;
  notifications?: number;
  alertItems?: AlertBreakdownItem[];
  searchHits?: GlobalSearchHit[];
  onSelectSearchHit?: (hit: GlobalSearchHit) => void;
  children: React.ReactNode;
}

export function PlatformAdminShell({
  nav,
  active,
  onChange,
  notifications = 0,
  alertItems = [],
  searchHits = [],
  onSelectSearchHit,
  children,
}: PlatformAdminShellProps) {
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const isRoutePending = useRouterState({ select: (s) => s.status === "pending" });
  const { dark, toggle } = useAdminThemeMode();
  const account = useAccount();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [desktopOpen, setDesktopOpen] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const searchRef = useRef<HTMLDivElement>(null);
  const alertsRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  const profileName = useMemo(() => {
    const p = account.data?.profile;
    const full = p ? `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() : "";
    return full || "مدير المنصة";
  }, [account.data?.profile]);

  const profileEmail = account.data?.profile?.email ?? account.data?.user?.email ?? "";
  const initialChar = (profileName || profileEmail || "م").trim().charAt(0).toUpperCase();

  useEffect(() => {
    if (!mobileOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileOpen]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMobileOpen(false);
        setSearchOpen(false);
        setAlertsOpen(false);
        setProfileOpen(false);
      }
    }
    function handleMouseDown(e: MouseEvent) {
      const target = e.target as Node;
      if (searchRef.current && !searchRef.current.contains(target)) {
        setSearchOpen(false);
      }
      if (alertsRef.current && !alertsRef.current.contains(target)) {
        setAlertsOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(target)) {
        setProfileOpen(false);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleMouseDown);
    };
  }, []);

  const filteredSearchHits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const tabMatches: GlobalSearchHit[] = nav
      .filter((item) => item.label.toLowerCase().includes(q))
      .map((item) => ({
        id: `tab:${item.key}`,
        label: item.label,
        sublabel: "قسم في لوحة الإدارة",
        category: "tab",
        tab: item.key,
      }));
    const entityMatches = searchHits.filter(
      (h) =>
        h.label.toLowerCase().includes(q) ||
        h.sublabel.toLowerCase().includes(q),
    );
    return [...tabMatches, ...entityMatches].slice(0, 8);
  }, [nav, searchHits, searchQuery]);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await queryClient.cancelQueries();
      await signOutEverything();
      queryClient.clear();
      await router.invalidate();
      navigate({ to: "/auth", replace: true });
    } finally {
      setSigningOut(false);
    }
  }

  function handleMenuToggle() {
    if (typeof window !== "undefined" && window.innerWidth >= 1024) {
      setDesktopOpen((v) => !v);
    } else {
      setMobileOpen((v) => !v);
    }
  }

  function handleSelectNav(key: string) {
    onChange(key);
    setMobileOpen(false);
  }

  const sidebarContent = (isMobileDrawer: boolean) => (
    <div className="flex h-full flex-col bg-[#141715] text-[#EDF0ED] select-none">
      {/* رأس القائمة الجانبية */}
      <div className="flex items-start justify-between gap-2 border-b border-white/[0.07] px-5 pt-5 pb-4">
        <Link
          to="/"
          className="min-w-0 flex-1 text-center lg:text-start"
          onClick={() => setMobileOpen(false)}
        >
          <span className="inline-flex items-baseline gap-1 font-display text-xl font-extrabold tracking-tight">
            <span className="text-white">Insti</span>
            <span className="text-[#22C55E]">DZ</span>
          </span>
          <span className="mt-1 block text-[11px] leading-relaxed text-[#8E9892]">
            نظام رقمي للمؤسسات التعليمية والتكوينية في الجزائر
          </span>
        </Link>
        {isMobileDrawer && (
          <button
            type="button"
            aria-label="إغلاق القائمة"
            onClick={() => setMobileOpen(false)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#9CA7A0] transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* روابط الأقسام */}
      <nav
        aria-label="التنقل الرئيسي للوحة مدير المنصة"
        className="flex-1 space-y-1 overflow-y-auto px-3 py-3"
      >
        {nav.map((item) => {
          const Icon = item.icon;
          const isActive = item.key === active;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => handleSelectNav(item.key)}
              className={`group flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-start text-[13.5px] transition-colors ${
                isActive
                  ? "bg-[#0F6B4E] font-bold text-white shadow-sm"
                  : "font-medium text-[#C8D0CB] hover:bg-white/[0.06] hover:text-white"
              }`}
            >
              <Icon
                className={`h-[18px] w-[18px] shrink-0 transition-colors ${
                  isActive ? "text-white" : "text-[#9CA7A0] group-hover:text-white"
                }`}
              />
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {typeof item.badge === "number" && item.badge > 0 && (
                <span
                  className={`inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                    isActive
                      ? "bg-white/20 text-white"
                      : "bg-[#22C55E]/15 text-[#4ADE80]"
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* زر تسجيل الخروج في الأسفل */}
      <div className="border-t border-white/[0.07] p-3">
        <button
          type="button"
          disabled={signingOut}
          onClick={handleSignOut}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-red-500/30 bg-red-500/[0.04] px-4 py-2.5 text-sm font-semibold text-[#F28B82] transition-colors hover:bg-red-500/15 disabled:opacity-50"
        >
          <LogOut className="h-4 w-4 shrink-0" />
          <span>{signingOut ? "جارٍ تسجيل الخروج…" : "تسجيل الخروج"}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="platform-admin-theme min-h-screen overflow-x-hidden bg-canvas text-foreground">
      <div className="flex min-h-screen w-full">
        {/* القائمة الجانبية لسطح المكتب */}
        {desktopOpen && (
          <aside className="sticky top-0 hidden h-screen w-[272px] shrink-0 border-e border-sidebar-border lg:block">
            {sidebarContent(false)}
          </aside>
        )}

        {/* القائمة الجانبية المنزلقة للجوال والأجهزة اللوحية */}
        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
            <button
              type="button"
              aria-label="إغلاق القائمة الجانبية"
              className="absolute inset-0 bg-black/55 backdrop-blur-[1px]"
              onClick={() => setMobileOpen(false)}
            />
            <div className="absolute inset-y-0 start-0 w-[280px] max-w-[85vw] shadow-2xl">
              {sidebarContent(true)}
            </div>
          </div>
        )}

        {/* منطقة المحتوى الرئيسية */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* الشريط العلوي */}
          <header className="sticky top-0 z-30 border-b border-border bg-card/95 backdrop-blur-sm">
            <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2.5 px-3 py-2.5 sm:px-6">
              {/* اليمين (بداية السطر في RTL): زر القائمة + البحث */}
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <button
                  type="button"
                  aria-label="تبديل القائمة الجانبية"
                  onClick={handleMenuToggle}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary/70 text-foreground transition-colors hover:bg-accent"
                >
                  <Menu className="h-[18px] w-[18px]" />
                </button>

                <div ref={searchRef} className="relative min-w-0 flex-1 max-w-md">
                  <Search className="pointer-events-none absolute inset-y-0 start-3.5 my-auto h-4 w-4 text-muted-foreground" />
                  <input
                    type="search"
                    value={searchQuery}
                    onFocus={() => setSearchOpen(true)}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setSearchOpen(true);
                    }}
                    placeholder="ابحث في اللوحة"
                    aria-label="ابحث في اللوحة"
                    className="h-10 w-full rounded-xl border border-border bg-muted/70 ps-10 pe-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:bg-card focus:outline-none"
                  />

                  {searchOpen && searchQuery.trim().length > 0 && (
                    <div className="absolute start-0 top-full z-50 mt-2 w-full min-w-[260px] rounded-xl border border-border bg-popover p-1.5 shadow-[var(--shadow-lift)]">
                      {filteredSearchHits.length === 0 ? (
                        <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                          لا توجد نتائج مطابقة لـ «{searchQuery}»
                        </p>
                      ) : (
                        <ul className="max-h-72 space-y-0.5 overflow-y-auto">
                          {filteredSearchHits.map((hit) => (
                            <li key={hit.id}>
                              <button
                                type="button"
                                onClick={() => {
                                  if (onSelectSearchHit) {
                                    onSelectSearchHit(hit);
                                  } else {
                                    onChange(hit.tab);
                                  }
                                  setSearchOpen(false);
                                  setSearchQuery("");
                                }}
                                className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-start text-xs transition-colors hover:bg-accent"
                              >
                                <span className="min-w-0">
                                  <span className="block truncate font-semibold text-foreground">
                                    {hit.label}
                                  </span>
                                  <span className="block truncate text-[11px] text-muted-foreground">
                                    {hit.sublabel}
                                  </span>
                                </span>
                                <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                  {hit.category === "tab"
                                    ? "قسم"
                                    : hit.category === "institution"
                                      ? "مؤسسة"
                                      : hit.category === "user"
                                        ? "مستخدم"
                                        : "دفعة"}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* اليسار (نهاية السطر في RTL): الوضع الليلي + الإشعارات + ملف المدير */}
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  aria-label="تحديث البيانات"
                  title="تحديث البيانات"
                  onClick={() => void queryClient.invalidateQueries()}
                  className="hidden h-10 w-10 items-center justify-center rounded-xl border border-border bg-secondary/70 text-foreground transition-colors hover:bg-accent sm:flex"
                >
                  <RefreshCw className={`h-4 w-4 ${isRoutePending ? "animate-spin" : ""}`} />
                </button>

                <button
                  type="button"
                  aria-label={dark ? "التبديل إلى الوضع النهاري" : "التبديل إلى الوضع الليلي"}
                  title={dark ? "الوضع النهاري" : "الوضع الليلي"}
                  onClick={toggle}
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-secondary/70 text-foreground transition-colors hover:bg-accent"
                >
                  {dark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
                </button>

                {/* زر الإشعارات */}
                <div ref={alertsRef} className="relative">
                  <button
                    type="button"
                    aria-label="الإشعارات والتنبيهات"
                    onClick={() => setAlertsOpen((v) => !v)}
                    className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-secondary/70 text-foreground transition-colors hover:bg-accent"
                  >
                    <Bell className="h-[18px] w-[18px]" />
                    {notifications > 0 && (
                      <span className="absolute -top-1 -end-1 inline-flex min-w-[18px] items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-[18px] text-destructive-foreground tabular-nums">
                        {notifications > 99 ? "99+" : notifications}
                      </span>
                    )}
                  </button>

                  {alertsOpen && (
                    <div className="absolute end-0 top-full z-50 mt-2 w-72 rounded-xl border border-border bg-popover p-3 shadow-[var(--shadow-lift)]">
                      <div className="flex items-center justify-between border-b border-border pb-2">
                        <span className="text-xs font-bold text-foreground">
                          تنبيهات المنصة ({notifications})
                        </span>
                        <button
                          type="button"
                          onClick={() => setAlertsOpen(false)}
                          className="text-xs text-muted-foreground hover:text-foreground"
                        >
                          إغلاق
                        </button>
                      </div>

                      {alertItems.filter((a) => a.count > 0).length === 0 ? (
                        <p className="py-5 text-center text-xs text-muted-foreground">
                          لا توجد تنبيهات معلقة حاليًا.
                        </p>
                      ) : (
                        <ul className="mt-2 space-y-1">
                          {alertItems
                            .filter((a) => a.count > 0)
                            .map((item) => (
                              <li key={item.key}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onChange(item.tab);
                                    setAlertsOpen(false);
                                  }}
                                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-start text-xs transition-colors hover:bg-accent"
                                >
                                  <span className="font-medium text-foreground">{item.label}</span>
                                  <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-bold text-warning tabular-nums">
                                    {item.count}
                                  </span>
                                </button>
                              </li>
                            ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>

                {/* بطاقة حساب المدير */}
                <div ref={profileRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setProfileOpen((v) => !v)}
                    className="flex items-center gap-2 rounded-xl border border-border bg-secondary/50 px-2 py-1.5 text-start transition-colors hover:bg-accent sm:px-2.5"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-bold text-brand-foreground">
                      {initialChar}
                    </span>
                    <span className="hidden min-w-0 max-w-[125px] sm:block">
                      <span className="block truncate text-xs font-bold leading-tight text-foreground">
                        {profileName}
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        مدير النظام
                      </span>
                    </span>
                    <ChevronDown className="hidden h-3.5 w-3.5 text-muted-foreground sm:block" />
                  </button>

                  {profileOpen && (
                    <div className="absolute end-0 top-full z-50 mt-2 w-56 rounded-xl border border-border bg-popover p-2 shadow-[var(--shadow-lift)]">
                      <div className="border-b border-border px-2.5 py-2">
                        <p className="truncate text-xs font-bold text-foreground">{profileName}</p>
                        {profileEmail && (
                          <p className="truncate text-[11px] text-muted-foreground" dir="ltr">
                            {profileEmail}
                          </p>
                        )}
                      </div>
                      <div className="mt-1.5 space-y-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            onChange("security");
                            setProfileOpen(false);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                        >
                          <ShieldCheck className="h-4 w-4 text-primary" />
                          <span>الأمان والمصادقة الثنائية</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void queryClient.invalidateQueries();
                            setProfileOpen(false);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                        >
                          <RefreshCw className="h-4 w-4 text-muted-foreground" />
                          <span>تحديث البيانات</span>
                        </button>
                        <button
                          type="button"
                          disabled={signingOut}
                          onClick={handleSignOut}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-destructive transition-colors hover:bg-destructive-soft"
                        >
                          <LogOut className="h-4 w-4" />
                          <span>{signingOut ? "جارٍ تسجيل الخروج…" : "تسجيل الخروج"}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </header>

          {/* المحتوى الداخلي */}
          <main className="mx-auto w-full max-w-[1440px] flex-1 px-3 py-5 sm:px-6 sm:py-6">
            {children}
          </main>

          <footer className="border-t border-border px-4 py-4 text-center text-xs text-muted-foreground">
            Insti DZ — لوحة تحكم مدير المنصة · نظام رقمي للمؤسسات التعليمية والتكوينية في الجزائر
          </footer>
        </div>
      </div>
    </div>
  );
}
