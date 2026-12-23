import React from 'react';

export function SkeletonTableRows({ cols = 6, rows = 6 }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, r) => (
        <tr key={r}>
          {Array.from({ length: cols }).map((__, c) => {
            if (c === 0) {
              return (
                <td key={c}>
                  <div className="skel-stack" style={{ gap: 5 }}>
                    <span className={`skel skel-line ${r % 2 === 0 ? 'skel-w-75' : 'skel-w-60'}`} />
                    <span className="skel skel-line sm skel-w-45" />
                  </div>
                </td>
              );
            }
            if (c === cols - 1) {
              return (
                <td key={c} style={{ textAlign: 'right' }}>
                  <span className="skel skel-badge" style={{ display: 'inline-block' }} />
                </td>
              );
            }
            return (
              <td key={c}>
                <span className={`skel skel-line ${(r + c) % 2 === 0 ? 'skel-w-60' : 'skel-w-85'}`} />
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}

export function SkeletonPageHeader() {
  return (
    <div className="page-header">
      <div className="skel-stack" style={{ width: 280, maxWidth: '100%' }}>
        <span className="skel skel-line lg skel-w-75" />
        <span className="skel skel-line sm skel-w-85" />
      </div>
      <div className="page-actions">
        <span className="skel skel-btn" />
        <span className="skel skel-btn" style={{ width: 130 }} />
      </div>
    </div>
  );
}

export function SkeletonKpiCards({ count = 4, gridClass = 'kpi-grid-4' }) {
  return (
    <div className={gridClass}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="kpi-card" style={{ gap: 10 }}>
          <span className="skel skel-line sm skel-w-60" />
          <span className="skel skel-line xl skel-w-45" />
          <span className="skel skel-line sm skel-w-75" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonDashboard() {
  return (
    <>
      <div className="dash-kpis-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="dkpi-card" style={{ gap: 12 }}>
            <span className="skel skel-line sm skel-w-60" />
            <span className="skel skel-line xl skel-w-30" style={{ height: 32 }} />
            <span className="skel skel-rect" style={{ height: 6 }} />
          </div>
        ))}
      </div>
      <div className="dash-main-grid">
        <div className="dash-left-col">
          <div className="dash-panel" style={{ padding: 18 }}>
            <span className="skel skel-line lg skel-w-45" style={{ marginBottom: 16 }} />
            <span className="skel skel-rect" style={{ height: 190 }} />
          </div>
          <div className="dash-panel">
            <div className="dash-panel-head">
              <span className="skel skel-line skel-w-30" />
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <tbody>
                  <SkeletonTableRows cols={7} rows={5} />
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <div className="dash-panel" style={{ padding: 16 }}>
          <span className="skel skel-line lg skel-w-45" style={{ marginBottom: 14 }} />
          <div className="skel-stack" style={{ gap: 12 }}>
            {Array.from({ length: 4 }).map((_, i) => (
              <span key={i} className="skel skel-rect" style={{ height: 112, borderRadius: 12 }} />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

export function SkeletonRecordsShell() {
  return (
    <>
      <SkeletonPageHeader />
      <SkeletonKpiCards count={4} gridClass="kpi-grid-4" />
      <div className="card">
        <div className="table-wrap">
          <table className="data-table">
            <tbody>
              <SkeletonTableRows cols={9} rows={6} />
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

export function SkeletonRecordDetail() {
  const FormCard = ({ fields = 6 }) => (
    <div className="card mb-3">
      <div className="card-header">
        <span className="skel skel-line skel-w-45" />
      </div>
      <div className="card-body">
        <div className="form-grid">
          {Array.from({ length: fields }).map((_, i) => (
            <div key={i} className="form-group" style={{ gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span className="skel skel-line sm skel-w-45" />
                <span className="skel skel-line sm" style={{ width: 54 }} />
              </div>
              <span className="skel skel-rect" style={{ height: 34 }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <div className="detail-action-bar">
        <div className="skel-row" style={{ gap: 12 }}>
          <span className="skel skel-btn" style={{ width: 74 }} />
          <div className="skel-stack" style={{ width: 220 }}>
            <span className="skel skel-line lg skel-w-75" />
            <span className="skel skel-line sm skel-w-85" />
          </div>
        </div>
        <div className="skel-row">
          <span className="skel skel-btn" />
          <span className="skel skel-btn" />
          <span className="skel skel-btn" style={{ width: 120 }} />
        </div>
      </div>
      <div className="workspace-split">
        <div className="card">
          <div className="viewer-toolbar">
            <span className="skel skel-line skel-w-45" />
            <div className="skel-row">
              <span className="skel skel-btn" style={{ width: 60, height: 28 }} />
              <span className="skel skel-btn" style={{ width: 60, height: 28 }} />
            </div>
          </div>
          <div style={{ padding: 16, background: 'var(--surface-muted)' }}>
            <span className="skel skel-rect" style={{ height: 640 }} />
          </div>
        </div>
        <div>
          <FormCard fields={6} />
          <FormCard fields={4} />
          <FormCard fields={3} />
          <div className="card mb-3">
            <div className="card-header">
              <span className="skel skel-line skel-w-45" />
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <tbody>
                  <SkeletonTableRows cols={6} rows={2} />
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export function SkeletonUploadPage() {
  return (
    <>
      <SkeletonPageHeader />
      <div className="card mb-3">
        <div className="card-body">
          <span className="skel skel-rect" style={{ height: 175 }} />
          <div style={{ display: 'flex', justifyContent: 'center', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
            {Array.from({ length: 5 }).map((_, i) => (
              <span key={i} className="skel skel-rect" style={{ width: 130, height: 28, borderRadius: 999 }} />
            ))}
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-header">
          <span className="skel skel-line skel-w-30" />
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <tbody>
              <SkeletonTableRows cols={6} rows={5} />
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

export function SkeletonListRows({ count = 4 }) {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="popover-item" style={{ cursor: 'default' }}>
          <div className="skel-stack" style={{ gap: 6 }}>
            <span className="skel skel-line skel-w-75" />
            <span className="skel skel-line sm skel-w-45" />
          </div>
        </div>
      ))}
    </>
  );
}

export function SkeletonLogin() {
  return (
    <div className="auth-split">
      <section className="auth-left">
        <div className="auth-brand">
          <span className="skel skel-rect" style={{ width: 40, height: 40 }} />
          <div className="skel-stack" style={{ width: 140, gap: 5 }}>
            <span className="skel skel-line" />
            <span className="skel skel-line sm skel-w-60" />
          </div>
        </div>
        <div className="auth-form-wrap skel-stack" style={{ gap: 16 }}>
          <span className="skel skel-line xl skel-w-60" />
          <span className="skel skel-line sm skel-w-75" style={{ marginBottom: 14 }} />
          <div className="skel-stack" style={{ gap: 6 }}>
            <span className="skel skel-line sm skel-w-30" />
            <span className="skel skel-rect" style={{ height: 44 }} />
          </div>
          <div className="skel-stack" style={{ gap: 6 }}>
            <span className="skel skel-line sm skel-w-30" />
            <span className="skel skel-rect" style={{ height: 44 }} />
          </div>
          <span className="skel skel-rect" style={{ height: 46, marginTop: 10 }} />
        </div>
        <span className="skel skel-line sm skel-w-45" />
      </section>
      <aside className="auth-right">
        <div className="auth-right-inner skel-stack" style={{ gap: 20 }}>
          <span className="skel skel-line sm skel-w-30" />
          <span className="skel skel-rect" style={{ height: 96 }} />
          <span className="skel skel-line skel-w-85" />
          <div className="skel-stack" style={{ gap: 16, marginTop: 24 }}>
            <span className="skel skel-rect" style={{ height: 46 }} />
            <span className="skel skel-rect" style={{ height: 46 }} />
            <span className="skel skel-rect" style={{ height: 46 }} />
          </div>
        </div>
      </aside>
    </div>
  );
}

export function SkeletonAppBoot({ children }) {
  return (
    <div className="skel-page-boot">
      <div className="skel-sidebar">
        <span className="skel skel-rect" style={{ height: 40, marginBottom: 12 }} />
        {Array.from({ length: 5 }).map((_, i) => (
          <span key={i} className="skel skel-rect" style={{ height: 34 }} />
        ))}
      </div>
      <div className="skel-main">
        <div className="skel-topbar">
          <span className="skel skel-line skel-w-30" style={{ maxWidth: 180 }} />
          <div className="skel-row">
            <span className="skel skel-rect" style={{ width: 32, height: 32 }} />
            <span className="skel skel-rect" style={{ width: 110, height: 32 }} />
          </div>
        </div>
        <div className="page-content">{children || <SkeletonDashboard />}</div>
      </div>
    </div>
  );
}
