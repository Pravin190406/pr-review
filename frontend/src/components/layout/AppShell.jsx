import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../services/api.js';
import { formatDateTime, initials } from '../../utils/format.js';
import {
  ApprovedIcon,
  BellIcon,
  CollapseChevronIcon,
  DashboardIcon,
  ExpandChevronIcon,
  LogoutIcon,
  MenuIcon,
  RecordsIcon,
  ReviewIcon,
  UploadIcon,
} from '../common/Icons.jsx';
import { SkeletonListRows } from '../common/Skeletons.jsx';
import { useToast } from '../common/ToastContext.jsx';

const NAV_ITEMS = [
  { path: '/dashboard', label: 'Dashboard', Icon: DashboardIcon },
  { path: '/upload', label: 'Upload Documents', Icon: UploadIcon },
  { path: '/records', label: 'Extracted Records', Icon: RecordsIcon },
  { path: '/needs-review', label: 'Needs Review', Icon: ReviewIcon, badgeKey: 'pending' },
  { path: '/approved', label: 'Approved Records', Icon: ApprovedIcon },
];

export default function AppShell({
  user,
  route,
  breadcrumb,
  unreadCount,
  pendingCount,
  onNavigate,
  onLogout,
  onRefreshBadges,
  children,
}) {
  const { showToast } = useToast();
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('dw_sidebar_collapsed') !== '0';
    } catch {
      return true;
    }
  });
  const [hoverExpanded, setHoverExpanded] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifItems, setNotifItems] = useState(null);
  const [notifLoading, setNotifLoading] = useState(false);
  const notifRef = useRef(null);
  const sidebarRef = useRef(null);

  useEffect(() => {
    const handleOutside = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('click', handleOutside);
    return () => document.removeEventListener('click', handleOutside);
  }, []);

  const toggleCollapse = () => {
    const next = !collapsed;
    setCollapsed(next);
    setHoverExpanded(false);
    try {
      localStorage.setItem('dw_sidebar_collapsed', next ? '1' : '0');
    } catch {
      /* ignore */
    }
  };

  const handleToggleNotif = async (e) => {
    e.stopPropagation();
    if (notifOpen) {
      setNotifOpen(false);
      return;
    }
    setNotifOpen(true);
    setNotifLoading(true);
    const items = await onRefreshBadges();
    setNotifItems(items || []);
    setNotifLoading(false);
  };

  const handleMarkAllRead = async (e) => {
    e.stopPropagation();
    try {
      await api.post('/api/dashboard/notifications/read-all');
      const next = await onRefreshBadges();
      setNotifItems(next || []);
      showToast('All notifications marked as read.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleOpenNotifItem = async (item) => {
    setNotifOpen(false);
    try {
      await api.post(`/api/dashboard/notifications/${item.id}/read`);
    } catch {
      /* ignore */
    }
    onRefreshBadges();
    if (item.record_id) onNavigate(`/records/${item.record_id}`);
  };

  const shellClass = [
    'app-shell',
    collapsed ? 'sidebar-collapsed' : '',
    collapsed && hoverExpanded ? 'sidebar-hover-open' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const sidebarClass = [
    'sidebar',
    collapsed && hoverExpanded ? 'hover-expanded' : '',
    mobileOpen ? 'open' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={shellClass} id="app-shell">
      <div
        className={`sidebar-backdrop ${mobileOpen ? 'open' : ''}`}
        onClick={() => setMobileOpen(false)}
      />

      <aside
        ref={sidebarRef}
        className={sidebarClass}
        id="sidebar"
        aria-label="Primary navigation"
        onMouseEnter={() => {
          if (collapsed) setHoverExpanded(true);
        }}
        onMouseLeave={() => setHoverExpanded(false)}
        onFocus={() => {
          if (collapsed) setHoverExpanded(true);
        }}
        onBlur={(e) => {
          if (sidebarRef.current && !sidebarRef.current.contains(e.relatedTarget)) {
            setHoverExpanded(false);
          }
        }}
      >
        <div className="sidebar-brand">
          <div className="sidebar-brand-main">
            <div className="sidebar-logo-wrap">
              <img src="/assets/delisle-walwyn-logo.jpg" alt="Delisle Walwyn St. Maarten" />
            </div>
            <div className="sidebar-brand-text">
              <div className="sidebar-brand-name">DELISLE WALWYN</div>
              <div className="sidebar-brand-sub">Port Operations</div>
            </div>
          </div>
          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={toggleCollapse}
            title={collapsed ? 'Pin sidebar open' : 'Collapse to hover rail'}
            aria-label="Toggle sidebar"
          >
            {collapsed ? <ExpandChevronIcon /> : <CollapseChevronIcon />}
          </button>
        </div>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map(({ path, label, Icon, badgeKey }) => {
            const active = route === path || (path === '/records' && route.startsWith('/records/'));
            return (
              <button
                key={path}
                type="button"
                className={`nav-item ${active ? 'active' : ''}`}
                title={label}
                onClick={() => {
                  setMobileOpen(false);
                  onNavigate(path);
                }}
              >
                <Icon />
                <span className="nav-label">{label}</span>
                {badgeKey === 'pending' && pendingCount > 0 ? (
                  <span className="nav-badge">{pendingCount}</span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user-card">
            <div className="sidebar-user-avatar">{initials(user.full_name)}</div>
            <div className="sidebar-user-info">
              <div className="sidebar-user-name">{user.full_name}</div>
              <div className="sidebar-user-role">{user.title || user.role}</div>
            </div>
            <button
              type="button"
              className="sidebar-logout-btn"
              onClick={onLogout}
              title="Logout"
              aria-label="Logout"
            >
              <LogoutIcon />
            </button>
          </div>
        </div>
      </aside>

      <div className="main-wrapper">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              aria-label="Open menu"
              onClick={() => setMobileOpen((prev) => !prev)}
            >
              <MenuIcon />
            </button>
            <div className="dash-welcome">
              <strong>Welcome back, {user.full_name}!</strong>
              <span>{breadcrumb}</span>
            </div>
          </div>

          <div className="topbar-right">
            <div ref={notifRef} style={{ position: 'relative' }}>
              <button
                type="button"
                className="icon-btn"
                aria-label="Notifications"
                title="Notifications"
                onClick={handleToggleNotif}
              >
                <BellIcon />
                {unreadCount > 0 ? (
                  <span className="count-pill">{unreadCount > 99 ? '99+' : unreadCount}</span>
                ) : null}
              </button>

              {notifOpen ? (
                <div className="popover" style={{ display: 'block' }}>
                  <div
                    className="popover-head"
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
                  >
                    <span>Notifications</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: '2px 8px', minHeight: 24, color: 'var(--brand-green)' }}
                      onClick={handleMarkAllRead}
                    >
                      Mark all read
                    </button>
                  </div>
                  <div className="popover-list">
                    {notifLoading ? (
                      <SkeletonListRows count={4} />
                    ) : !notifItems || notifItems.length === 0 ? (
                      <div className="state-box" style={{ padding: 18 }}>
                        No notifications yet.
                      </div>
                    ) : (
                      notifItems.map((it) => (
                        <div
                          key={it.id}
                          className="popover-item"
                          style={
                            it.is_read
                              ? { opacity: 0.72 }
                              : { background: '#F6FAF7', borderLeft: '3px solid #087443' }
                          }
                          onClick={() => handleOpenNotifItem(it)}
                        >
                          <div
                            style={{
                              fontSize: 12.5,
                              color: 'var(--text-primary)',
                              fontWeight: it.is_read ? 500 : 600,
                            }}
                          >
                            {it.message}
                          </div>
                          <div className="text-muted" style={{ fontSize: 11, marginTop: 3 }}>
                            {formatDateTime(it.created_at)}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="user-chip">
              <div className="avatar" style={{ background: '#E2EFE6', color: '#075C37' }}>
                {initials(user.full_name)}
              </div>
              <div className="user-meta">
                <div className="name">{user.full_name}</div>
                <div className="role">{user.title || user.role}</div>
              </div>
            </div>

            <button type="button" className="btn btn-ghost btn-sm" onClick={onLogout} title="Logout">
              <LogoutIcon />
              <span>Logout</span>
            </button>
          </div>
        </header>

        <main className="page-content">{children}</main>
      </div>
    </div>
  );
}
