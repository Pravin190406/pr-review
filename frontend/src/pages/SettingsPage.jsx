import React, { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { withMinSkeleton } from '../utils/format.js';
import { RefreshIcon } from '../components/common/Icons.jsx';
import { SkeletonPageHeader, SkeletonTableRows } from '../components/common/Skeletons.jsx';
import { useToast } from '../components/common/ToastContext.jsx';

export default function SettingsPage() {
  const { showToast } = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  useEffect(() => {
    let active = true;
    withMinSkeleton(api.get('/api/settings'), 320)
      .then((res) => { if (active) setData(res); })
      .catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const handleTestEmphas = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.post('/api/settings/test-emphas');
      setTestResult({ ok: true, message: `${res.message} (token cached server-side)` });
      showToast('Emphas API reachable!', 'success');
    } catch (err) {
      setTestResult({ ok: false, message: err.message });
      showToast('Emphas API test failed.', 'error');
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return (
      <>
        <SkeletonPageHeader />
        <div className="grid-2">
          <div className="card"><div className="table-wrap"><table className="data-table"><tbody><SkeletonTableRows cols={2} rows={5} /></tbody></table></div></div>
          <div className="card"><div className="table-wrap"><table className="data-table"><tbody><SkeletonTableRows cols={2} rows={6} /></tbody></table></div></div>
        </div>
      </>
    );
  }
  if (error) return <div className="info-banner error">{error}</div>;

  const o = data.ocr_api;
  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings &amp; OCR Integration</h1>
          <p className="page-subtitle">Emphas Document Extraction API status, upload rules, and role-based access overview</p>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Emphas Document Extraction API</h2>
            <button type="button" className="btn btn-primary btn-sm" disabled={testing} onClick={handleTestEmphas}>
              <RefreshIcon /> Test Token Connection
            </button>
          </div>
          <div className="card-body">
            <table className="data-table">
              <tbody>
                <tr><td className="text-muted">Base URL</td><td className="mono">{o.base_url}</td></tr>
                <tr><td className="text-muted">Layout ID</td><td className="mono">{o.layout_id}</td></tr>
                <tr><td className="text-muted">Token Validity</td><td>{o.token_validity_minutes} minutes (server-side cached)</td></tr>
                <tr>
                  <td className="text-muted">Cached Token Status</td>
                  <td>
                    {o.token_cached
                      ? <span className="badge badge-green">Active ({o.token_ttl_remaining_seconds}s remaining)</span>
                      : <span className="badge badge-slate">Not cached (requested on next upload)</span>}
                  </td>
                </tr>
                <tr><td className="text-muted">Token Security</td><td><span className="badge badge-blue">Backend-only — never exposed to browser</span></td></tr>
                {o.last_error ? <tr><td className="text-muted">Last Error</td><td style={{ color: 'var(--red-700)', fontSize: 12 }}>{o.last_error}</td></tr> : null}
              </tbody>
            </table>
            {testing ? (
              <div className="mt-3 skel-stack">
                <span className="skel skel-line skel-w-75" />
                <span className="skel skel-line sm skel-w-45" />
              </div>
            ) : testResult ? (
              <div className={`info-banner mt-3 ${testResult.ok ? '' : 'error'}`} style={{ marginBottom: 0 }}>
                {testResult.message}
              </div>
            ) : null}
          </div>
        </div>

        <div className="card">
          <div className="card-header"><h2 className="card-title">Upload &amp; Validation Rules</h2></div>
          <div className="card-body">
            <table className="data-table">
              <tbody>
                <tr><td className="text-muted">Allowed Formats</td><td className="mono">{data.upload_rules.allowed_extensions.join(', ')}</td></tr>
                <tr><td className="text-muted">Max File Size</td><td>{data.upload_rules.max_size_mb} MB per file</td></tr>
                <tr><td className="text-muted">Duplicate Detection</td><td>SHA-256 content hash warning</td></tr>
                <tr><td className="text-muted">Storage Access</td><td>Controlled authenticated endpoint only</td></tr>
                <tr><td className="text-muted">Audit Trail</td><td>Immutable SQLite table (UPDATE/DELETE blocked)</td></tr>
                <tr><td className="text-muted">Signed-In Role</td><td><strong>{data.current_user.full_name}</strong> ({data.current_user.role})</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {data.users && data.users.length > 0 ? (
        <div className="card">
          <div className="card-header"><h2 className="card-title">Registered Accounts (Admin View)</h2></div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Name</th><th>Email</th><th>Title</th><th>Role</th><th>Status</th></tr></thead>
              <tbody>
                {data.users.map((u) => (
                  <tr key={u.id || u.email}>
                    <td style={{ fontWeight: 600 }}>{u.full_name}</td>
                    <td className="mono">{u.email}</td>
                    <td>{u.title}</td>
                    <td><span className="badge badge-blue">{u.role}</span></td>
                    <td>{u.is_active ? <span className="badge badge-green">Active</span> : <span className="badge badge-red">Disabled</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </>
  );
}
