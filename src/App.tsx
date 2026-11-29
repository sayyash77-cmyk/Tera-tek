import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Boxes,
  Building2,
  CreditCard,
  Database,
  LayoutDashboard,
  Menu,
  Moon,
  Receipt,
  RotateCcw,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Sun,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { apiRequest } from './lib/api.ts';
import { ToastBanner } from './components/UI.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton.tsx';
import { PrintDocumentModal, type PrintableDocument } from './pdf/PrintDocumentModal.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { SalesPage } from './pages/SalesPage.tsx';
import { PurchasesPage } from './pages/PurchasesPage.tsx';
import { CapacityPage } from './pages/CapacityPage.tsx';
import { PrintedCardsPage } from './pages/PrintedCardsPage.tsx';
import { CustomersPage, SuppliersPage } from './pages/CustomersSuppliersPage.tsx';
import { CardTypesPage } from './pages/CardTypesPage.tsx';
import { PaymentsTreasuriesPage } from './pages/PaymentsTreasuriesPage.tsx';
import { ExpensesPage, ReturnsPage } from './pages/ExpensesReturnsPage.tsx';
import { AccountingPage } from './pages/AccountingPage.tsx';
import { AssetsPage } from './pages/AssetsPage.tsx';
import { ReportsPage } from './pages/ReportsPage.tsx';
import { SystemPage } from './pages/SystemPage.tsx';

interface NavSection {
  title: string;
  items: Array<{ id: string; label: string; icon: React.ComponentType<{ className?: string }> }>;
}

const NAV_SECTIONS: NavSection[] = [
  {
    title: 'الرئيسية والتشغيل',
    items: [
      { id: 'dashboard', label: 'لوحة التحكم', icon: LayoutDashboard },
      { id: 'sales', label: 'المبيعات', icon: ShoppingCart },
      { id: 'purchases', label: 'المشتريات', icon: ShoppingBag },
      { id: 'returns', label: 'المرتجعات', icon: RotateCcw },
    ],
  },
  {
    title: 'المخزون والبطاقات',
    items: [
      { id: 'capacity', label: 'مخزون السعة الرقمية', icon: Database },
      { id: 'card_types', label: 'بطاقات الإنترنت', icon: CreditCard },
      { id: 'printed_cards', label: 'الكروت المطبوعة والمستودعات', icon: Boxes },
    ],
  },
  {
    title: 'الأطراف والمالية',
    items: [
      { id: 'customers', label: 'العملاء', icon: Users },
      { id: 'suppliers', label: 'الموردون', icon: Truck },
      { id: 'payments', label: 'الدفعات والصناديق', icon: Wallet },
      { id: 'expenses', label: 'المصروفات', icon: Receipt },
    ],
  },
  {
    title: 'المحاسبة والتقارير',
    items: [
      { id: 'accounting', label: 'المحاسبة والقيود', icon: BookOpen },
      { id: 'assets', label: 'الأصول الثابتة والإهلاك', icon: Building2 },
      { id: 'reports', label: 'مركز التقارير', icon: BarChart3 },
      { id: 'system', label: 'الإعدادات والنسخ الاحتياطي', icon: Settings },
    ],
  },
];

export default function App() {
  const [page, setPage] = useState('dashboard');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [dark, setDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tera_theme') === 'dark';
    } catch {
      return false;
    }
  });
  const [settings, setSettings] = useState<Record<string, string>>({
    business_name: 'Tera Pro',
    currency: 'YER',
    currency_symbol: 'ر.ي',
  });
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [printDoc, setPrintDoc] = useState<PrintableDocument | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    try {
      localStorage.setItem('tera_theme', dark ? 'dark' : 'light');
    } catch {
      // ignore storage failure
    }
  }, [dark]);

  const loadSettings = useCallback(async () => {
    try {
      const s = await apiRequest<Record<string, string>>('/api/settings');
      setSettings(s);
    } catch {
      // keep fallback settings
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const notify = useCallback((type: 'success' | 'error', text: string) => {
    setToast({ type, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const currentNavLabel =
    NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.id === page)?.label || 'لوحة التحكم';

  const pageProps = {
    settings,
    onNavigate: (target: string) => {
      setPage(target);
      setDrawerOpen(false);
    },
    onNotify: notify,
    onPrint: (doc: PrintableDocument) => setPrintDoc(doc),
    onSettingsChanged: loadSettings,
  };

  const renderSidebarNav = () => (
    <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
      {NAV_SECTIONS.map((sec) => (
        <div key={sec.title}>
          <div className="px-3 mb-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            {sec.title}
          </div>
          <div className="space-y-0.5">
            {sec.items.map((item) => {
              const Icon = item.icon;
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setPage(item.id);
                    setDrawerOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-teal-700 text-white dark:bg-teal-600'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100" dir="rtl">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 sticky top-0 h-screen no-print">
        <div className="h-16 px-5 flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <img src="/icon.svg" alt="Tera Pro" className="w-8 h-8 rounded-lg shrink-0" />
          <span className="font-display text-lg font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            Tera Pro
          </span>
        </div>
        {renderSidebarNav()}
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="w-72 max-w-[85vw] bg-white dark:bg-slate-900 h-full flex flex-col border-l border-slate-200 dark:border-slate-800 shadow-xl">
            <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <img src="/icon.svg" alt="Tera Pro" className="w-7 h-7 rounded-lg" />
                <span className="font-display text-base font-extrabold">Tera Pro</span>
              </div>
              <button type="button" onClick={() => setDrawerOpen(false)} className="p-2 rounded-lg text-slate-500">
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderSidebarNav()}
          </div>
          <button
            type="button"
            aria-label="إغلاق القائمة"
            onClick={() => setDrawerOpen(false)}
            className="flex-1 bg-slate-950/50"
          />
        </div>
      )}

      {/* Main Content Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Single-Row Top Header */}
        <header className="h-16 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 sticky top-0 z-30 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="القائمة"
              className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="font-semibold text-slate-500 dark:text-slate-400 hidden sm:inline truncate">
                {settings.business_name || 'Tera Pro'}
              </span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
              <span className="font-bold text-slate-900 dark:text-slate-100 truncate">{currentNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              aria-label={dark ? 'التبديل للوضع الفاتح' : 'التبديل للوضع الداكن'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span className="hidden sm:inline">{dark ? 'الوضع الفاتح' : 'الوضع الداكن'}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto no-print">
          {page === 'dashboard' && <DashboardPage {...pageProps} />}
          {page === 'sales' && <SalesPage {...pageProps} />}
          {page === 'purchases' && <PurchasesPage {...pageProps} />}
          {page === 'returns' && <ReturnsPage {...pageProps} />}
          {page === 'capacity' && <CapacityPage {...pageProps} />}
          {page === 'card_types' && <CardTypesPage {...pageProps} />}
          {page === 'printed_cards' && <PrintedCardsPage {...pageProps} />}
          {page === 'customers' && <CustomersPage {...pageProps} />}
          {page === 'suppliers' && <SuppliersPage {...pageProps} />}
          {page === 'payments' && <PaymentsTreasuriesPage {...pageProps} />}
          {page === 'expenses' && <ExpensesPage {...pageProps} />}
          {page === 'accounting' && <AccountingPage {...pageProps} />}
          {page === 'assets' && <AssetsPage {...pageProps} />}
          {page === 'reports' && <ReportsPage {...pageProps} />}
          {page === 'system' && <SystemPage {...pageProps} />}
        </main>
      </div>

      {/* Global Print/PDF Engine, Offline Indicator & Toast */}
      <PrintDocumentModal doc={printDoc} settings={settings} onClose={() => setPrintDoc(null)} />
      <OfflineIndicator />
      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
