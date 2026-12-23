import React, { useCallback, useEffect, useState } from 'react';
import { API_BASE } from '../config.js';
import { api } from '../services/api.js';
import { formatDateTime, withMinSkeleton } from '../utils/format.js';
import { DownloadIcon, FilterIcon } from '../components/common/Icons.jsx';
import { SkeletonPageHeader, SkeletonTableRows } from '../components/common/Skeletons.jsx';
import { useToast } from '../components/common/ToastContext.jsx';

const TABS = [
  ['daily', 'Daily'],
  ['monthly', 'Monthly'],
  ['vessel', 'Vessel-Wise'],
  ['pending', 'Pending Review'],
  ['approved', 'Approved'],
  ['failed', 'Failed OCR'],
];

export default function ReportsPage() {
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState('daily');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [draftFrom, setDraftFrom] = useState('');
  const [draftTo, setDraftTo] = useState('');
  const [dateOpen, setDateOpen] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (from = dateFrom, to = dateTo) => {
    setLoading(true);
    setError('');
    const qs = new URLSearchParams();
    if (from) qs.set('date_from', from);
    if (to) qs.set('date_to', to);
    try {
      const res = await withMinSkeleton(api.get(`/api/reports/summary?${qs.toString()}`), 320);
      setData(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo]);

  useEffect(() => {
    load('', '');
  }, [load]);

  if (loading && !data) {
    return (
      <>
        <SkeletonPageHeader />
        <div className="card">
          <div className="table-wrap">
            <table className="data-table"><tbody><SkeletonTableRows cols={5} rows={6} /></tbody></table>
          </div>
        </div>
      </>
    );
  }
  if (error) return <div className="info-banner error">{error}</div>;

  const renderTable = () => {
    if (loading) {
      return <table className="data-table"><tbody><SkeletonTableRows cols={5} rows={5} /></tbody></table>;
    }
    if (activeTab === 'daily') {
      return (
        <table className="data-table">
          <thead><tr><th>Date (UTC)</th><th>Total Documents</th><th>Live Uploads</th><th>Demo Seed</th><th>Failed</th></tr></thead>
          <tbody>
            {data.daily.length === 0
              ? <tr><td colSpan={5}><div className="state-box">No records in selected date range.</div></td></tr>
              : data.daily.map((r) => (
                <tr key={r.day}><td className="mono">{r.day}</td><td><strong>{r.total}</strong></td><td>{r.live_count}</td><td>{r.demo_count}</td><td>{r.failed_count}</td></tr>
              ))}
          </tbody>
        </table>
      );
    }
    if (activeTab === 'monthly') {
      return (
        <table className="data-table">
          <thead><tr><th>Month</th><th>Total Documents</th><th>Live Uploads</th><th>Demo Seed</th><th>Failed</th></tr></thead>
          <tbody>
            {data.monthly.length === 0
              ? <tr><td colSpan={5}><div className="state-box">No monthly data found.</div></td></tr>
              : data.monthly.map((r) => (
                <tr key={r.month}><td className="mono">{r.month}</td><td><strong>{r.total}</strong></td><td>{r.live_count}</td><td>{r.demo_count}</td><td>{r.failed_count}</td></tr>
              ))}
          </tbody>
        </table>
      );
    }
    if (activeTab === 'vessel') {
      return (
        <table className="data-table">
          <thead><tr><th>Vessel</th><th>Cruise Line</th><th>Total</th><th>Pending</th><th>Verified</th><th>Approved</th><th>Live / Demo</th></tr></thead>
          <tbody>
            {data.vessel_wise.map((r) => (
              <tr key={r.vessel_name}><td style={{ fontWeight: 600 }}>{r.vessel_name}</td><td>{r.cruise_line}</td><td><strong>{r.total}</strong></td><td>{r.pending_review}</td><td>{r.verified}</td><td>{r.approved}</td><td>{r.live_count} / {r.demo_count}</td></tr>
            ))}
          </tbody>
        </table>
      );
    }
    if (activeTab === 'pending') {
      return (
        <table className="data-table">
          <thead><tr><th>Crew Member</th><th>Vessel</th><th>Nationality</th><th>Embarkation</th><th>Type</th></tr></thead>
          <tbody>
            {data.pending_records.length === 0
              ? <tr><td colSpan={5}><div className="state-box">No pending review records.</div></td></tr>
              : data.pending_records.map((r, i) => (
                <tr key={r.id || i}><td style={{ fontWeight: 600 }}>{r.full_name || r.original_filename}</td><td>{r.vessel_name || '—'}</td><td>{r.nationality || '—'}</td><td className="mono">{r.embarkation_date || '—'}</td><td>{r.is_demo ? <span className="badge badge-demo">Demo</span> : <span className="badge badge-blue">Live</span>}</td></tr>
              ))}
          </tbody>
        </table>
      );
    }
    if (activeTab === 'approved') {
      return (
        <table className="data-table">
          <thead><tr><th>Crew Member</th><th>Vessel</th><th>Approved By</th><th>Approved At</th><th>Type</th></tr></thead>
          <tbody>
            {data.approved_records.length === 0
              ? <tr><td colSpan={5}><div className="state-box">No approved records yet.</div></td></tr>
              : data.approved_records.map((r, i) => (
                <tr key={r.id || i}><td style={{ fontWeight: 600 }}>{r.full_name}</td><td>{r.vessel_name || '—'}</td><td>{r.approved_by_name || '—'}</td><td>{formatDateTime(r.approved_at)}</td><td>{r.is_demo ? <span className="badge badge-demo">Demo</span> : <span className="badge badge-blue">Live</span>}</td></tr>
              ))}
          </tbody>
        </table>
      );
    }
    return (
      <table className="data-table">
        <thead><tr><th>Document Name</th><th>Error Reason</th><th>Timestamp</th><th>Type</th></tr></thead>
        <tbody>
          {data.failed_documents.length === 0
            ? <tr><td colSpan={4}><div className="state-box">No failed OCR documents.</div></td></tr>
            : data.failed_documents.map((r, i) => (
              <tr key={r.id || i}><td style={{ fontWeight: 600 }}>{r.original_filename}</td><td style={{ color: 'var(--red-700)' }}>{r.processing_error || 'Unknown error'}</td><td>{formatDateTime(r.created_at)}</td><td>{r.is_demo ? <span className="badge badge-demo">Demo</span> : <span className="badge badge-blue">Live</span>}</td></tr>
            ))}
        </tbody>
      </table>
    );
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Operational Reports</h1>
          <p className="page-subtitle">Daily, monthly, vessel-wise, review queue, approval, and OCR failure summaries</p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              window.location.href = `${API_BASE}/api/reports/export`;
              showToast('Downloading CSV report...', 'success');
            }}
          >
            <DownloadIcon /> Export Records CSV
          </button>
        </div>
      </div>

      <div className="card">
        <div className="compact-toolbar">
          <div className="tabs" style={{ borderBottom: 'none', padding: 0, gap: 2 }}>
            {TABS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`tab-btn ${activeTab === id ? 'active' : ''}`}
                onClick={() => setActiveTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="compact-toolbar-right">
            <button
              type="button"
              className={`filter-toggle-btn ${dateOpen || dateFrom || dateTo ? 'active' : ''}`}
              onClick={() => setDateOpen((p) => !p)}
            >
              <FilterIcon />
              Date Filter {(dateFrom || dateTo) ? <span className="filter-count-pill">1</span> : null}
            </button>
            {(dateFrom || dateTo) ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setDateFrom('');
                  setDateTo('');
                  setDraftFrom('');
                  setDraftTo('');
                  load('', '');
                }}
              >
                Clear
              </button>
            ) : null}
          </div>
        </div>

        <div
          className={`collapsible-filters ${dateOpen ? 'open' : ''}`}
          style={{ gridTemplateColumns: '180px 180px auto 1fr' }}
        >
          <div className="form-group">
            <label className="form-label">Date From</label>
            <input className="form-control" type="date" value={draftFrom} onChange={(e) => setDraftFrom(e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label">Date To</label>
            <input className="form-control" type="date" value={draftTo} onChange={(e) => setDraftTo(e.target.value)} />
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setDateFrom(draftFrom);
                setDateTo(draftTo);
                setDateOpen(false);
                load(draftFrom, draftTo);
              }}
            >
              Apply
            </button>
          </div>
          <div />
        </div>

        <div className="table-wrap table-scroll-frame">{renderTable()}</div>
      </div>
    </>
  );
}
