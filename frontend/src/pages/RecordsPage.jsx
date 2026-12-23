import React, { useCallback, useEffect, useState } from 'react';
import { API_BASE } from '../config.js';
import { api } from '../services/api.js';
import { withMinSkeleton } from '../utils/format.js';
import CountryFlag from '../components/common/CountryFlag.jsx';
import StatusBadge from '../components/common/StatusBadge.jsx';
import Modal from '../components/common/Modal.jsx';
import { DownloadIcon, FilterIcon, UploadIcon } from '../components/common/Icons.jsx';
import { SkeletonTableRows } from '../components/common/Skeletons.jsx';
import { useToast } from '../components/common/ToastContext.jsx';

export default function RecordsPage({
  onNavigate,
  presetStatus = '',
  title = 'Extracted Records',
  subtitle = 'Review, filter, validate, and approve extracted crew Letters of Guarantee',
  initialQuery = '',
}) {
  const { showToast } = useToast();
  const [vessels, setVessels] = useState([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [rejectTargetId, setRejectTargetId] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  const [draft, setDraft] = useState({
    q: initialQuery,
    passport: '',
    vessel: '',
    status: presetStatus,
    embark_from: '',
    embark_to: '',
    arrival_from: '',
  });
  const [filters, setFilters] = useState({
    q: initialQuery,
    passport: '',
    vessel: '',
    status: presetStatus,
    arrival_from: '',
    arrival_to: '',
    embark_from: '',
    embark_to: '',
    sort_by: 'embarkation_date',
    sort_dir: 'asc',
    page: 1,
    page_size: 10,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState({ items: [], total: 0, page: 1, page_size: 10, summary: null });

  // Reset when switching between /records, /needs-review, /approved
  useEffect(() => {
    setDraft((prev) => ({
      ...prev,
      q: initialQuery,
      passport: '',
      vessel: '',
      status: presetStatus,
      embark_from: '',
      embark_to: '',
      arrival_from: '',
    }));
    setFilters({
      q: initialQuery,
      passport: '',
      vessel: '',
      status: presetStatus,
      arrival_from: '',
      arrival_to: '',
      embark_from: '',
      embark_to: '',
      sort_by: 'embarkation_date',
      sort_dir: 'asc',
      page: 1,
      page_size: 10,
    });
    setSelectedIds(new Set());
  }, [presetStatus, initialQuery]);

  useEffect(() => {
    let active = true;
    api.get('/api/vessels')
      .then((res) => { if (active) setVessels(res.items || []); })
      .catch(() => { if (active) setVessels([]); });
    return () => { active = false; };
  }, []);

  const buildQuery = useCallback((f) => {
    const qs = new URLSearchParams();
    Object.entries(f).forEach(([k, v]) => {
      if (v !== '' && v !== null && v !== undefined) qs.set(k, String(v));
    });
    return qs.toString();
  }, []);

  const load = useCallback(async (activeFilters = filters) => {
    setLoading(true);
    setError('');
    try {
      const res = await withMinSkeleton(api.get(`/api/records?${buildQuery(activeFilters)}`), 320);
      setData(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [buildQuery, filters]);

  useEffect(() => {
    load(filters);
  }, [filters, load]);

  const applyFilters = () => {
    setDrawerOpen(false);
    setFilters((prev) => ({ ...prev, ...draft, page: 1 }));
  };

  const clearFilters = () => {
    setDraft({ q: '', passport: '', vessel: '', status: '', embark_from: '', embark_to: '', arrival_from: '' });
    setFilters((prev) => ({
      ...prev,
      q: '',
      passport: '',
      vessel: '',
      status: '',
      arrival_from: '',
      arrival_to: '',
      embark_from: '',
      embark_to: '',
      page: 1,
    }));
  };

  const handleSort = (col) => {
    setFilters((prev) => ({
      ...prev,
      sort_by: col,
      sort_dir: prev.sort_by === col && prev.sort_dir === 'asc' ? 'desc' : 'asc',
    }));
  };

  const toggleAll = (checked) => {
    if (checked) setSelectedIds(new Set(data.items.map((r) => r.id)));
    else setSelectedIds(new Set());
  };

  const toggleOne = (id, checked) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const confirmReject = async () => {
    const reason = rejectReason.trim();
    if (!reason) {
      showToast('Rejection reason is required.', 'warning');
      return;
    }
    try {
      await api.post(`/api/records/${rejectTargetId}/reject`, { comments: reason });
      setRejectTargetId(null);
      setRejectReason('');
      showToast('Record rejected.', 'info');
      load(filters);
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const s = data.summary;
  const activeFilterCount = [
    filters.passport,
    filters.vessel,
    filters.status,
    filters.embark_from,
    filters.embark_to,
    filters.arrival_from,
  ].filter(Boolean).length;
  const totalPages = Math.max(1, Math.ceil((data.total || 0) / (data.page_size || 10)));
  const start = data.total === 0 ? 0 : (data.page - 1) * data.page_size + 1;
  const end = Math.min(data.total, data.page * data.page_size);

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">{title}</h1>
          <p className="page-subtitle">{subtitle}</p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              window.location.href = `${API_BASE}/api/reports/export?${buildQuery(filters)}`;
              showToast('Generating CSV export...', 'success');
            }}
          >
            <DownloadIcon /> Export CSV
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onNavigate('/upload')}>
            <UploadIcon /> Upload Document
          </button>
        </div>
      </div>

      <div className="kpi-grid-4">
        <div className="kpi-card">
          <span className="kpi-label">Total Records</span>
          <span className="kpi-value">{s ? s.total : <span className="skel skel-line xl skel-w-45" />}</span>
        </div>
        <div className="kpi-card amber">
          <span className="kpi-label">Needs Review</span>
          <span className="kpi-value">{s ? s.needs_review : <span className="skel skel-line xl skel-w-45" />}</span>
        </div>
        <div className="kpi-card green">
          <span className="kpi-label">Verified / Approved</span>
          <span className="kpi-value">{s ? s.verified + s.approved : <span className="skel skel-line xl skel-w-45" />}</span>
        </div>
        <div className="kpi-card blue">
          <span className="kpi-label">Processing</span>
          <span className="kpi-value">{s ? s.processing : <span className="skel skel-line xl skel-w-45" />}</span>
        </div>
      </div>

      <div className="card">
        <div className="compact-toolbar">
          <div className="compact-toolbar-left">
            <input
              className="form-control compact-search"
              placeholder="Search crew name, nationality, file..."
              style={{ width: 280 }}
              value={draft.q}
              onChange={(e) => setDraft((prev) => ({ ...prev, q: e.target.value }))}
              onKeyDown={(e) => { if (e.key === 'Enter') applyFilters(); }}
            />
          </div>
          <div className="compact-toolbar-right">
            <button
              type="button"
              className={`filter-toggle-btn ${drawerOpen || activeFilterCount > 0 ? 'active' : ''}`}
              onClick={() => setDrawerOpen((prev) => !prev)}
            >
              <FilterIcon />
              Filters {activeFilterCount > 0 ? <span className="filter-count-pill">{activeFilterCount}</span> : null}
            </button>
            {(activeFilterCount > 0 || filters.q) ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>
                Clear
              </button>
            ) : null}
          </div>
        </div>

        <div className={`collapsible-filters ${drawerOpen ? 'open' : ''}`}>
          <div className="form-group">
            <label className="form-label">Passport #</label>
            <input
              className="form-control"
              placeholder="Passport number"
              value={draft.passport}
              onChange={(e) => setDraft((prev) => ({ ...prev, passport: e.target.value }))}
            />
          </div>
          <div className="form-group">
            <label className="form-label">Vessel</label>
            <select
              className="form-control"
              value={draft.vessel}
              onChange={(e) => setDraft((prev) => ({ ...prev, vessel: e.target.value }))}
            >
              <option value="">All Vessels</option>
              {vessels.map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Review Status</label>
            <select
              className="form-control"
              value={draft.status}
              onChange={(e) => setDraft((prev) => ({ ...prev, status: e.target.value }))}
            >
              <option value="">All Statuses</option>
              <option value="NEEDS_REVIEW">Needs Review</option>
              <option value="EXTRACTED">Extracted</option>
              <option value="VERIFIED">Verified</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
              <option value="PROCESSING">Processing</option>
              <option value="FAILED">Failed</option>
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Embark From</label>
            <input
              className="form-control"
              type="date"
              value={draft.embark_from}
              onChange={(e) => setDraft((prev) => ({ ...prev, embark_from: e.target.value }))}
            />
          </div>
          <div className="form-group">
            <label className="form-label">Embark To</label>
            <input
              className="form-control"
              type="date"
              value={draft.embark_to}
              onChange={(e) => setDraft((prev) => ({ ...prev, embark_to: e.target.value }))}
            />
          </div>
          <div className="form-group">
            <label className="form-label">Arrival From</label>
            <input
              className="form-control"
              type="date"
              value={draft.arrival_from}
              onChange={(e) => setDraft((prev) => ({ ...prev, arrival_from: e.target.value }))}
            />
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={applyFilters}>
              Apply
            </button>
          </div>
        </div>

        {selectedIds.size > 0 ? (
          <div
            style={{
              display: 'flex',
              padding: '8px 16px',
              background: 'var(--navy-50)',
              borderBottom: '1px solid var(--border-subtle)',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: 12.5,
            }}
          >
            <span>{selectedIds.size} record(s) selected</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedIds(new Set())}>
              Clear Selection
            </button>
          </div>
        ) : null}

        <div className="table-wrap table-scroll-frame">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 34 }}>
                  <input
                    type="checkbox"
                    checked={data.items.length > 0 && data.items.every((r) => selectedIds.has(r.id))}
                    onChange={(e) => toggleAll(e.target.checked)}
                  />
                </th>
                <th className="sortable" onClick={() => handleSort('full_name')}>Crew Member</th>
                <th className="sortable" onClick={() => handleSort('passport_number')}>Passport #</th>
                <th className="sortable" onClick={() => handleSort('nationality')}>Nationality</th>
                <th className="sortable" onClick={() => handleSort('vessel_name')}>Vessel</th>
                <th className="sortable" onClick={() => handleSort('arrival_date')}>Arrival</th>
                <th className="sortable" onClick={() => handleSort('embarkation_date')}>Embarkation</th>
                <th className="sortable" onClick={() => handleSort('review_status')}>Status</th>
                <th className="sticky-right" style={{ textAlign: 'left', width: 190 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <SkeletonTableRows cols={9} rows={6} />
              ) : error ? (
                <tr>
                  <td colSpan={9}>
                    <div className="info-banner error" style={{ margin: 12 }}>{error}</div>
                  </td>
                </tr>
              ) : data.items.length === 0 ? (
                <tr>
                  <td colSpan={9}>
                    <div className="state-box">
                      <strong>No matching records</strong>
                      Adjust your filters or upload a new Letter of Guarantee.
                    </div>
                  </td>
                </tr>
              ) : (
                data.items.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <input
                        type="checkbox"
                        checked={selectedIds.has(r.id)}
                        onChange={(e) => toggleOne(r.id, e.target.checked)}
                      />
                    </td>
                    <td>
                      <div style={{ fontWeight: 600, color: 'var(--navy-900)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap', whiteSpace: 'nowrap' }}>
                        <span className="cell-truncate" title={r.full_name || r.original_filename}>
                          {r.full_name || r.original_filename}
                        </span>
                        {r.is_demo ? <span className="badge badge-demo">Demo</span> : null}
                      </div>
                      <div className="cell-truncate" style={{ fontSize: 11.5, color: 'var(--text-muted)' }} title={r.position || ''}>
                        {r.position || '—'}
                      </div>
                    </td>
                    <td className="mono">
                      {r.passport_number || <span className="badge badge-red">Missing</span>}
                    </td>
                    <td><CountryFlag value={r.nationality} /></td>
                    <td style={{ whiteSpace: 'nowrap' }}>{r.vessel_name || '—'}</td>
                    <td className="mono">{r.arrival_date || '—'}</td>
                    <td className="mono">{r.embarkation_date || '—'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}><StatusBadge code={r.review_status} /></td>
                    <td className="sticky-right" style={{ textAlign: 'left', whiteSpace: 'nowrap' }}>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title="View & Edit"
                          onClick={() => onNavigate(`/records/${r.id}`)}
                        >
                          View
                        </button>
                        <a
                          className="btn btn-ghost btn-sm"
                          href={`${API_BASE}/api/documents/${r.document_id}/file?download=1`}
                          title="Download Original"
                        >
                          <DownloadIcon />
                        </a>
                        {r.review_status !== 'APPROVED' ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ color: 'var(--red-700)' }}
                            onClick={() => { setRejectTargetId(r.id); setRejectReason(''); }}
                          >
                            Reject
                          </button>
                        ) : (
                          <span className="badge badge-green" style={{ justifyContent: 'center', fontSize: 10.5 }}>
                            Approved
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="table-footer">
          <div>Showing {start}–{end} of {data.total} record(s)</div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={data.page <= 1}
              onClick={() => setFilters((prev) => ({ ...prev, page: Math.max(1, prev.page - 1) }))}
            >
              Previous
            </button>
            <span>Page {data.page} of {totalPages}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={data.page >= totalPages}
              onClick={() => setFilters((prev) => ({ ...prev, page: prev.page + 1 }))}
            >
              Next
            </button>
          </div>
        </div>
      </div>

      <Modal
        open={rejectTargetId !== null}
        title="Reject Record"
        onClose={() => setRejectTargetId(null)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setRejectTargetId(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-danger" onClick={confirmReject}>
              Reject Record
            </button>
          </>
        }
      >
        <div className="form-group">
          <label className="form-label">Rejection Reason *</label>
          <textarea
            className="form-control"
            rows={3}
            placeholder="Explain why this record is rejected..."
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
          />
        </div>
      </Modal>
    </>
  );
}
