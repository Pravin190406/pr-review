import React, { useCallback, useEffect, useState } from 'react';
import { api } from './services/api.js';
import { withMinSkeleton } from './utils/format.js';
import {
  SkeletonAppBoot,
  SkeletonDashboard,
  SkeletonLogin,
  SkeletonRecordDetail,
  SkeletonRecordsShell,
  SkeletonUploadPage,
} from './components/common/Skeletons.jsx';
import { useToast } from './components/common/ToastContext.jsx';
import AppShell from './components/layout/AppShell.jsx';
import LoginPage from './pages/LoginPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import UploadPage from './pages/UploadPage.jsx';
import RecordsPage from './pages/RecordsPage.jsx';
import RecordDetailPage from './pages/RecordDetailPage.jsx';
import VesselsPage from './pages/VesselsPage.jsx';
import ReportsPage from './pages/ReportsPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';

const ROUTE_TITLES = {
  '/dashboard': 'Port Operations Overview',
  '/upload': 'Upload Documents',
  '/records': 'Extracted Records',
  '/needs-review': 'Needs Review',
  '/approved': 'Approved Records',
  '/vessels': 'Vessels',
  '/reports': 'Reports',
  '/settings': 'Settings',
};

function parseHashRoute() {
  const raw = window.location.hash.replace(/^#/, '') || '/dashboard';
  return raw.startsWith('/') ? raw : `/${raw}`;
}

function getBootSkeleton(route) {
  if (/^\/records\/\d+$/.test(route)) return <SkeletonRecordDetail />;
  if (route === '/upload') return <SkeletonUploadPage />;
  if (route === '/records' || route === '/needs-review' || route === '/approved') return <SkeletonRecordsShell />;
  return <SkeletonDashboard />;
}

export default function App() {
  const { showToast } = useToast();
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState(null);
  const [route, setRoute] = useState(parseHashRoute);
  const [navQuery, setNavQuery] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);

  const navigate = useCallback((path, opts = {}) => {
    setNavQuery(opts.query || '');
    window.location.hash = path;
    setRoute(path);
  }, []);

  const refreshBadges = useCallback(async () => {
    try {
      const [notifRes, actionRes] = await Promise.all([
        api.get('/api/dashboard/notifications'),
        api.get('/api/dashboard/action-centre'),
      ]);
      setUnreadCount(Number(notifRes.unread_count || 0));
      setPendingCount(Number((actionRes.pending_verification && actionRes.pending_verification.count) || 0));
      return notifRes.items || [];
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    const onHash = () => setRoute(parseHashRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const me = await withMinSkeleton(api.get('/api/auth/me'), 280);
        if (!active) return;
        setUser(me.user);
        try { localStorage.setItem('dw_auth_hint', '1'); } catch { /* ignore */ }
      } catch {
        if (!active) return;
        setUser(null);
        try { localStorage.removeItem('dw_auth_hint'); } catch { /* ignore */ }
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    refreshBadges();
    const timer = setInterval(() => {
      if (!document.hidden) refreshBadges();
    }, 60000);
    return () => clearInterval(timer);
  }, [user, refreshBadges]);

  const handleLoginSuccess = (loggedUser) => {
    setUser(loggedUser);
    try { localStorage.setItem('dw_auth_hint', '1'); } catch { /* ignore */ }
    window.location.hash = '/dashboard';
    setRoute('/dashboard');
    showToast(`Welcome back, ${loggedUser.full_name}.`, 'success');
  };

  const handleLogout = async () => {
    try { await api.post('/api/auth/logout'); } catch { /* ignore */ }
    setUser(null);
    setUnreadCount(0);
    setPendingCount(0);
    try { localStorage.removeItem('dw_auth_hint'); } catch { /* ignore */ }
    window.location.hash = '/login';
    setRoute('/login');
    showToast('Signed out securely.', 'info');
  };

  if (booting) {
    let hinted = false;
    try { hinted = localStorage.getItem('dw_auth_hint') === '1'; } catch { /* ignore */ }
    return hinted ? <SkeletonAppBoot>{getBootSkeleton(route)}</SkeletonAppBoot> : <SkeletonLogin />;
  }

  if (!user) {
    return <LoginPage onSuccess={handleLoginSuccess} />;
  }

  const detailMatch = route.match(/^\/records\/(\d+)$/);
  let breadcrumb = ROUTE_TITLES[route] || 'Port Operations Overview';
  let page = <DashboardPage onNavigate={navigate} onMutated={refreshBadges} />;

  if (detailMatch) {
    breadcrumb = `Extracted Records / Record #${detailMatch[1]}`;
    page = <RecordDetailPage recordId={Number(detailMatch[1])} user={user} onNavigate={navigate} />;
  } else if (route === '/upload') {
    page = <UploadPage onNavigate={navigate} />;
  } else if (route === '/records') {
    page = <RecordsPage onNavigate={navigate} initialQuery={navQuery} />;
  } else if (route === '/needs-review') {
    page = (
      <RecordsPage
        onNavigate={navigate}
        presetStatus="NEEDS_REVIEW"
        title="Needs Review Queue"
        subtitle="Records with missing fields, handwritten notes, or validation issues requiring operator attention"
      />
    );
  } else if (route === '/approved') {
    page = (
      <RecordsPage
        onNavigate={navigate}
        presetStatus="APPROVED"
        title="Approved Records"
        subtitle="Finalized and locked Letters of Guarantee approved internally for immigration submission"
      />
    );
  } else if (route === '/vessels') {
    page = <VesselsPage onNavigate={navigate} />;
  } else if (route === '/reports') {
    page = <ReportsPage />;
  } else if (route === '/settings') {
    page = <SettingsPage />;
  }

  return (
    <AppShell
      user={user}
      route={route}
      breadcrumb={breadcrumb}
      unreadCount={unreadCount}
      pendingCount={pendingCount}
      onNavigate={navigate}
      onLogout={handleLogout}
      onRefreshBadges={refreshBadges}
    >
      {page}
    </AppShell>
  );
}
const testLintError = "intentional error";
