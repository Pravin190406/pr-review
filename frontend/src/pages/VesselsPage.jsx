import React, { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { withMinSkeleton } from '../utils/format.js';
import { UploadIcon } from '../components/common/Icons.jsx';
import { SkeletonPageHeader, SkeletonTableRows } from '../components/common/Skeletons.jsx';

export default function VesselsPage({ onNavigate }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await withMinSkeleton(api.get('/api/vessels'), 340);
        if (active) setItems(res.items || []);
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  if (loading) {
    return (
      <>
        <SkeletonPageHeader />
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <tbody><SkeletonTableRows cols={10} rows={4} /></tbody>
            </table>
          </div>
        </div>
      </>
    );
  }
  if (error) return <div className="info-banner error">{error}</div>;

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Vessels</h1>
          <p className="page-subtitle">Cruise vessels and associated Letter of Guarantee counts at Port St. Maarten</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={() => onNavigate('/upload')}>
            <UploadIcon /> Upload Document
          </button>
        </div>
      </div>

      <div className="card">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Vessel Name</th>
                <th>Cruise Line / Client</th>
                <th>IMO #</th>
                <th>Default Berth</th>
                <th>Total Records</th>
                <th>Needs Review</th>
                <th>Verified</th>
                <th>Approved</th>
                <th>Internal Readiness</th>
                <th style={{ textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr><td colSpan={10}><div className="state-box">No vessels recorded yet.</div></td></tr>
              ) : (
                items.map((v) => (
                  <tr key={v.name}>
                    <td style={{ fontWeight: 600, color: 'var(--navy-900)' }}>
                      {v.name} {v.is_demo ? <span className="badge badge-demo">Demo</span> : null}
                    </td>
                    <td>{v.cruise_line}</td>
                    <td className="mono">{v.imo_number || '—'}</td>
                    <td>{v.berth_default || '—'}</td>
                    <td><strong>{v.total_records}</strong></td>
                    <td>{v.needs_review ? <span className="badge badge-amber">{v.needs_review}</span> : '0'}</td>
                    <td>{v.verified ? <span className="badge badge-blue">{v.verified}</span> : '0'}</td>
                    <td>{v.approved ? <span className="badge badge-green">{v.approved}</span> : '0'}</td>
                    <td>
                      <span className={`badge ${v.readiness === 'Ready for internal review' ? 'badge-green' : v.readiness === 'Attention required' ? 'badge-amber' : 'badge-slate'}`}>
                        {v.readiness || 'Incomplete'}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onNavigate('/records', { query: v.name })}
                      >
                        View Records
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
