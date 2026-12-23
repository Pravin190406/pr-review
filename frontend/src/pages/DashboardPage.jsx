import React, { useCallback, useEffect, useState } from 'react';
import { API_BASE } from '../config.js';
import { api } from '../services/api.js';
import { formatDateTime, withMinSkeleton } from '../utils/format.js';
import CountryFlag from '../components/common/CountryFlag.jsx';
import StatusBadge from '../components/common/StatusBadge.jsx';
import {
  ApprovedIcon,
  BellIcon,
  DownloadIcon,
  FilterIcon,
  RecordsIcon,
  RefreshIcon,
  ReportsIcon,
  ReviewIcon,
  ShipIcon,
} from '../components/common/Icons.jsx';
import { SkeletonDashboard, SkeletonTableRows } from '../components/common/Skeletons.jsx';
import { useToast } from '../components/common/ToastContext.jsx';

function GroupedBarChart({ buckets = [] }) {
  const rawMax = Math.max(
    1,
    ...buckets.flatMap((b) => [b.uploaded || 0, b.extracted || 0, b.verified || 0])
  );
  const maxVal = rawMax <= 4 ? 4 : Math.ceil(rawMax / 2) * 2;
  const midVal = Math.round(maxVal / 2);

  return (
    <div className="chart-plot">
      <div className="chart-y-axis" aria-hidden="true">
        <span>{maxVal}</span>
        <span>{midVal}</span>
        <span>0</span>
      </div>
      <div className="chart-bars-wrap">
        {buckets.map((b, i) => {
          const upH = Math.round(((b.uploaded || 0) / maxVal) * 160);
          const exH = Math.round(((b.extracted || 0) / maxVal) * 160);
          const veH = Math.round(((b.verified || 0) / maxVal) * 160);
          return (
            <div
              key={b.label || i}
              className="chart-group"
              title={`${b.label} — Uploaded: ${b.uploaded}, Extracted: ${b.extracted}, Verified: ${b.verified}`}
            >
              <div className="chart-group-bars">
                <div
                  className={`chart-bar uploaded ${b.uploaded ? '' : 'zero'}`}
                  style={{ height: b.uploaded ? Math.max(10, upH) : 4 }}
                />
                <div
                  className={`chart-bar extracted ${b.extracted ? '' : 'zero'}`}
                  style={{ height: b.extracted ? Math.max(10, exH) : 4 }}
                />
                <div
                  className={`chart-bar verified ${b.verified ? '' : 'zero'}`}
                  style={{ height: b.verified ? Math.max(10, veH) : 4 }}
                />
              </div>
              <div className="chart-group-label">{b.label}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function DashboardPage({ onNavigate, onMutated }) {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [range, setRange] = useState('30d');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [tableState, setTableState] = useState({
    q: '',
    country: '',
    vessel: '',
    status: '',
    sort_by: 'updated_at',
    sort_dir: 'desc',
    page: 1,
    page_size: 8,
  });

  const [summary, setSummary] = useState(null);
  const [trends, setTrends] = useState(null);
  const [actions, setActions] = useState(null);
  const [recent, setRecent] = useState(null);
  const [chartLoading, setChartLoading] = useState(false);
  const [tableLoading, setTableLoading] = useState(false);

  const loadAll = useCallback(async (selectedRange = range) => {
    setLoading(true);
    setError('');
    try {
      const [s, t, a, r] = await withMinSkeleton(
        Promise.all([
          api.get('/api/dashboard/summary'),
          api.get(`/api/dashboard/processing-trends?range=${selectedRange}`),
          api.get('/api/dashboard/action-centre'),
          api.get(`/api/dashboard/recent-records?page=1&page_size=${tableState.page_size}`),
        ]),
        360
      );
      setSummary(s);
      setTrends(t);
      setActions(a);
      setRecent(r);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [range, tableState.page_size]);

  useEffect(() => {
    loadAll('30d');
  }, [loadAll]);

  const reloadTable = useCallback(async (nextState) => {
    setTableState(nextState);
    setTableLoading(true);
    const qs = new URLSearchParams();
    Object.entries(nextState).forEach(([key, val]) => {
      if (val !== '' && val !== null && val !== undefined) qs.set(key, String(val));
    });
    try {
      const data = await withMinSkeleton(
        api.get(`/api/dashboard/recent-records?${qs.toString()}`),
        240
      );
      setRecent(data);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setTableLoading(false);
    }
  }, [showToast]);

  const handleRangeChange = async (nextRange) => {
    setRange(nextRange);
    setChartLoading(true);
    try {
      const data = await withMinSkeleton(
        api.get(`/api/dashboard/processing-trends?range=${nextRange}`),
        260
      );
      setTrends(data);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setChartLoading(false);
    }
  };

  const handleSort = (col) => {
    const dir = tableState.sort_by === col && tableState.sort_dir === 'asc' ? 'desc' : 'asc';
    reloadTable({ ...tableState, sort_by: col, sort_dir: dir });
  };

  if (loading) return <SkeletonDashboard />;
  if (error) return <div className="info-banner error">Failed to load dashboard: {error}</div>;

  const k = summary.kpis;
  const verifiedPct = k.total_letters > 0 ? Math.min(100, Math.round((k.verified_records / k.total_letters) * 100)) : 0;
  const pendingPct = k.total_letters > 0 ? Math.min(100, Math.round((k.pending_review / k.total_letters) * 100)) : 0;
  const livePct = k.total_letters > 0 ? Math.min(100, Math.round((k.live_letters / k.total_letters) * 100)) : 0;
  const vesselList = summary.vessel_summary || [];
  const countries = summary.countries || [];
  const totalPages = Math.max(1, Math.ceil(((recent && recent.total) || 0) / tableState.page_size));
  const activeFilterCount = [tableState.country, tableState.vessel, tableState.status].filter(Boolean).length;

  return (
    <>
      <div className="dash-kpis-3">
        <div className="dkpi-card hero" role="button" tabIndex={0} onClick={() => onNavigate('/records')}>
          <div className="dkpi-top">
            <span className="dkpi-title"><RecordsIcon /> Total Letters of Guarantee</span>
            <span className="dkpi-window">{k.live_letters} live · {k.demo_letters} demo</span>
          </div>
          <div className="dkpi-metric-row">
            <span className="dkpi-value">{k.total_letters}</span>
            {k.docs_delta_pct !== null ? (
              <span className="dkpi-delta">{k.docs_delta_pct >= 0 ? '+' : ''}{k.docs_delta_pct}%</span>
            ) : null}
          </div>
          <div className="dkpi-sub">Unique LoG documents stored in database</div>
          <div className="dkpi-bar-track">
            <div className="dkpi-bar-fill" style={{ width: `${Math.max(livePct, k.total_letters ? 10 : 0)}%` }} />
          </div>
          <div className="dkpi-foot">
            <span>+{k.uploaded_today} uploaded today</span>
            <span>{k.active_vessels} active vessel(s)</span>
          </div>
        </div>

        <div className="dkpi-card" role="button" tabIndex={0} onClick={() => onNavigate('/needs-review')}>
          <div className="dkpi-top">
            <span className="dkpi-title"><ReviewIcon /> Pending Review</span>
            <span className="dkpi-window">Needs attention</span>
          </div>
          <div className="dkpi-metric-row">
            <span className="dkpi-value">{k.pending_review}</span>
          </div>
          <div className="dkpi-sub">
            Records awaiting manual verification{k.failed_records ? ` · ${k.failed_records} failed OCR` : ''}
          </div>
          <div className="dkpi-bar-track">
            <div className="dkpi-bar-fill amber" style={{ width: `${pendingPct}%` }} />
          </div>
          <div className="dkpi-foot">
            <span>{k.processing_records} currently processing</span>
            <span>Click to review →</span>
          </div>
        </div>

        <div className="dkpi-card" role="button" tabIndex={0} onClick={() => onNavigate('/approved')}>
          <div className="dkpi-top">
            <span className="dkpi-title"><ApprovedIcon /> Verified Crew Records</span>
            <span className="dkpi-window">{k.approved_records} approved</span>
          </div>
          <div className="dkpi-metric-row">
            <span className="dkpi-value">{k.verified_records}</span>
            {k.verified_delta_pct !== null ? (
              <span className="dkpi-delta">{k.verified_delta_pct >= 0 ? '+' : ''}{k.verified_delta_pct}%</span>
            ) : null}
          </div>
          <div className="dkpi-sub">
            Verified &amp; approved records ({k.verified_only} verified · {k.approved_records} approved)
          </div>
          <div className="dkpi-bar-track">
            <div className="dkpi-bar-fill" style={{ width: `${verifiedPct}%` }} />
          </div>
          <div className="dkpi-foot">
            <span>{k.upcoming_embarkations} scheduled embarkations</span>
            <span>{verifiedPct}% of total</span>
          </div>
        </div>
      </div>

      <div className="dash-main-grid">
        <div className="dash-left-col">
          <section className="dash-panel">
            <div className="dash-panel-head">
              <div>
                <h2 className="dash-panel-title"><ReportsIcon /> Immigration Processing Overview</h2>
                <p className="dash-panel-sub">Unique document extraction and crew verification activity (retries not double-counted)</p>
              </div>
              <div className="range-pills" role="tablist" aria-label="Time range">
                {['7d', '30d', '90d'].map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={`range-pill ${range === r ? 'active' : ''}`}
                    onClick={() => handleRangeChange(r)}
                  >
                    {r === '7d' ? '7 days' : r === '30d' ? '30 days' : '90 days'}
                  </button>
                ))}
              </div>
            </div>

            <div className="chart-grid">
              {chartLoading ? (
                <span className="skel skel-rect" style={{ height: 214, gridColumn: '1 / -1' }} />
              ) : (
                <>
                  <GroupedBarChart buckets={trends.buckets} />
                  <div className="chart-side-legend">
                    <div className="legend-item">
                      <div className="legend-head">
                        <span className="legend-dot" style={{ background: '#6CA087' }} />
                        Uploaded ({range})
                      </div>
                      <div className="legend-val">{trends.totals.uploaded}</div>
                      <div className="legend-sub">{trends.all_time.uploaded} all-time unique</div>
                    </div>
                    <div className="legend-item">
                      <div className="legend-head">
                        <span className="legend-dot" style={{ background: '#087443' }} />
                        OCR Extracted
                      </div>
                      <div className="legend-val">{trends.totals.extracted}</div>
                      <div className="legend-sub">{trends.all_time.extracted} all-time unique</div>
                    </div>
                    <div className="legend-item">
                      <div className="legend-head">
                        <span className="legend-dot" style={{ background: '#075C37' }} />
                        Crew Verified
                      </div>
                      <div className="legend-val">{trends.totals.verified}</div>
                      <div className="legend-sub">{trends.all_time.verified} all-time total</div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </section>

          <section className="dash-panel dash-vessel-card">
            <div className="dash-panel-head">
              <div>
                <h2 className="dash-panel-title"><ShipIcon /> Vessel Documentation Summary</h2>
                <p className="dash-panel-sub">Internal document readiness per cruise vessel</p>
              </div>
              <span className="dkpi-window">{vesselList.length} vessel{vesselList.length === 1 ? '' : 's'}</span>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Vessel</th>
                    <th>Total</th>
                    <th>Pending</th>
                    <th>Verified</th>
                    <th>Approved</th>
                    <th>Internal Readiness</th>
                  </tr>
                </thead>
                <tbody>
                  {vesselList.length === 0 ? (
                    <tr>
                      <td colSpan={6}>
                        <div className="state-box" style={{ padding: 20 }}>No vessels recorded yet.</div>
                      </td>
                    </tr>
                  ) : (
                    vesselList.map((v) => (
                      <tr
                        key={v.name}
                        className="dash-vessel-row"
                        onClick={() => onNavigate('/records', { query: v.name })}
                        title={`View records for ${v.name}`}
                      >
                        <td style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                          {v.name} {v.is_demo ? <span className="badge badge-demo">Demo</span> : null}
                          <div style={{ fontSize: 11, fontWeight: 400, color: 'var(--text-muted)' }}>
                            {v.cruise_line || '—'}
                          </div>
                        </td>
                        <td><strong>{v.total_records}</strong></td>
                        <td>{v.needs_review ? <span className="badge badge-amber">{v.needs_review}</span> : '0'}</td>
                        <td>{v.verified_count || 0}</td>
                        <td>{v.approved ? <span className="badge badge-green">{v.approved}</span> : '0'}</td>
                        <td>
                          <span
                            className={`badge ${
                              v.readiness === 'Ready for internal review'
                                ? 'badge-green'
                                : v.readiness === 'Attention required'
                                  ? 'badge-amber'
                                  : 'badge-slate'
                            }`}
                          >
                            {v.readiness || 'Incomplete'}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <aside className="dash-panel" aria-label="Action Centre">
          <div className="dash-panel-head">
            <div>
              <h2 className="dash-panel-title"><BellIcon /> Action Centre</h2>
              <p className="dash-panel-sub">Items requiring your attention</p>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              title="Refresh Dashboard"
              onClick={async () => {
                await loadAll(range);
                if (onMutated) onMutated();
                showToast('Dashboard refreshed from database.', 'success');
              }}
            >
              <RefreshIcon /> Refresh
            </button>
          </div>

          <div className="action-centre-list">
            <div className="ac-card">
              <div className="ac-top">
                <span className="ac-tag missing">Missing Information</span>
                <span className="ac-count">{actions.missing_information.count} record(s)</span>
              </div>
              <div className="ac-title">{actions.missing_information.count} active record(s) incomplete</div>
              <div className="ac-desc">{actions.missing_information.summary}</div>
              <button type="button" className="ac-btn" onClick={() => onNavigate('/needs-review')}>
                View Details
              </button>
            </div>

            <div className="ac-card">
              <div className="ac-top">
                <span className="ac-tag pending">Pending Verification</span>
                <span className="ac-count">{actions.pending_verification.count} awaiting</span>
              </div>
              <div className="ac-title">{actions.pending_verification.count} record(s) need review</div>
              <div className="ac-desc">{actions.pending_verification.summary}</div>
              <button type="button" className="ac-btn" onClick={() => onNavigate('/needs-review')}>
                Review Records
              </button>
            </div>

            <div className="ac-card">
              <div className="ac-top">
                <span className="ac-tag failed">OCR Failures</span>
                <span className="ac-count">{actions.ocr_failures.count} failed</span>
              </div>
              <div className="ac-title">
                {actions.ocr_failures.count === 0
                  ? 'All extractions healthy'
                  : `${actions.ocr_failures.count} document(s) failed`}
              </div>
              <div className="ac-desc">{actions.ocr_failures.summary}</div>
              <button type="button" className="ac-btn" onClick={() => onNavigate('/upload')}>
                View Failed Documents
              </button>
            </div>

            <div className="ac-card">
              <div className="ac-top">
                <span className="ac-tag embark">Upcoming Embarkations</span>
                <span className="ac-count">{actions.upcoming_embarkations.count} crew</span>
              </div>
              <div className="ac-title">
                {actions.upcoming_embarkations.count === 0
                  ? 'No pending embarkations'
                  : `${actions.upcoming_embarkations.count} crew preparing to join`}
              </div>
              <div className="ac-desc">{actions.upcoming_embarkations.summary}</div>
              <button type="button" className="ac-btn" onClick={() => onNavigate('/records')}>
                View Upcoming Crew
              </button>
            </div>
          </div>
        </aside>
      </div>

      <section className="dash-panel dash-table-section">
        <div className="compact-toolbar">
          <div className="compact-toolbar-left">
            <h2 className="dash-panel-title">Recent Crew Immigration Records</h2>
          </div>
          <div className="compact-toolbar-right">
            <input
              className="form-control compact-search"
              placeholder="Search crew or document..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  reloadTable({ ...tableState, q: searchInput.trim(), page: 1 });
                }
              }}
            />
            <button
              type="button"
              className={`filter-toggle-btn ${filtersOpen || activeFilterCount ? 'active' : ''}`}
              onClick={() => setFiltersOpen((prev) => !prev)}
            >
              <FilterIcon />
              Filters {activeFilterCount ? <span className="filter-count-pill">{activeFilterCount}</span> : null}
            </button>
            {(activeFilterCount || tableState.q) ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setSearchInput('');
                  reloadTable({ ...tableState, q: '', country: '', vessel: '', status: '', page: 1 });
                }}
              >
                Clear
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                window.location.href = `${API_BASE}/api/reports/export`;
                showToast('Downloading CSV export...', 'success');
              }}
            >
              <DownloadIcon /> CSV
            </button>
          </div>
        </div>

        <div className={`collapsible-filters ${filtersOpen ? 'open' : ''}`}>
          <div className="form-group">
            <label className="form-label">Country</label>
            <select
              className="form-control"
              value={tableState.country}
              onChange={(e) => reloadTable({ ...tableState, country: e.target.value, page: 1 })}
            >
              <option value="">All Countries</option>
              {countries.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Vessel</label>
            <select
              className="form-control"
              value={tableState.vessel}
              onChange={(e) => reloadTable({ ...tableState, vessel: e.target.value, page: 1 })}
            >
              <option value="">All Vessels</option>
              {vesselList.map((v) => (
                <option key={v.name} value={v.name}>{v.name}</option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Status</label>
            <select
              className="form-control"
              value={tableState.status}
              onChange={(e) => reloadTable({ ...tableState, status: e.target.value, page: 1 })}
            >
              <option value="">All Statuses</option>
              <option value="NEEDS_REVIEW">Needs Review</option>
              <option value="VERIFIED">Verified</option>
              <option value="APPROVED">Approved</option>
              <option value="PROCESSING">Processing</option>
              <option value="FAILED">Failed</option>
            </select>
          </div>
        </div>

        <div className="table-wrap table-scroll-frame">
          <table className="data-table">
            <thead>
              <tr>
                <th className="sortable" onClick={() => handleSort('full_name')}>Crew Member</th>
                <th className="sortable" onClick={() => handleSort('nationality')}>Country / Flag</th>
                <th className="sortable" onClick={() => handleSort('vessel_name')}>Vessel</th>
                <th className="sortable" onClick={() => handleSort('arrival_date')}>Arrival</th>
                <th className="sortable" onClick={() => handleSort('embarkation_date')}>Embarkation</th>
                <th>Doc / Review Status</th>
                <th className="sticky-right" style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {tableLoading ? (
                <SkeletonTableRows cols={7} rows={4} />
              ) : !recent || recent.items.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="state-box">
                      <strong>No matching records</strong>
                      Upload a Letter of Guarantee or clear active filters.
                    </div>
                  </td>
                </tr>
              ) : (
                recent.items.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div style={{ fontWeight: 600, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="cell-truncate" style={{ maxWidth: 220 }} title={r.full_name || r.original_filename}>
                          {r.full_name || r.original_filename}
                        </span>
                        {r.is_demo ? <span className="badge badge-demo">Demo</span> : null}
                      </div>
                      <div className="cell-truncate" style={{ fontSize: 11, color: 'var(--text-muted)', maxWidth: 220 }}>
                        {r.position || r.original_filename}
                      </div>
                    </td>
                    <td><CountryFlag value={r.nationality} /></td>
                    <td style={{ whiteSpace: 'nowrap' }}>{r.vessel_name || '—'}</td>
                    <td className="mono">{r.arrival_date || '—'}</td>
                    <td className="mono">{r.embarkation_date || '—'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}><StatusBadge code={r.review_status} /></td>
                    <td className="sticky-right" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onNavigate(`/records/${r.id}`)}
                      >
                        View
                      </button>{' '}
                      <a
                        className="btn btn-ghost btn-sm"
                        href={`${API_BASE}/api/documents/${r.document_id}/file?download=1`}
                        title="Original Document"
                      >
                        <DownloadIcon />
                      </a>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="table-footer">
          <span>Showing {recent ? recent.items.length : 0} of {recent ? recent.total : 0} record(s)</span>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={tableState.page <= 1}
              onClick={() => reloadTable({ ...tableState, page: tableState.page - 1 })}
            >
              Prev
            </button>
            <span>Page {tableState.page} / {totalPages}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={tableState.page >= totalPages}
              onClick={() => reloadTable({ ...tableState, page: tableState.page + 1 })}
            >
              Next
            </button>
          </div>
        </div>
      </section>

      <div className="dash-meta-foot">
        <span>
          Last updated: <strong>{formatDateTime(summary.last_updated)}</strong> · OCR Success Rate:{' '}
          <strong>
            {k.ocr_success_rate !== null
              ? `${k.ocr_success_rate}% (${k.ocr_real_runs} live run(s))`
              : 'No live runs'}
          </strong>
        </span>
        <span>
          Avg Live Processing Time:{' '}
          <strong>{k.avg_processing_ms !== null ? `${(k.avg_processing_ms / 1000).toFixed(2)}s` : '—'}</strong>
        </span>
      </div>
    </>
  );
}
