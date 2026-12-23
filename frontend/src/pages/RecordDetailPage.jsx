import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { API_BASE } from '../config.js';
import { api } from '../services/api.js';
import { formatDateTime, withMinSkeleton } from '../utils/format.js';
import { validateClientSide } from '../utils/validation.js';
import StatusBadge from '../components/common/StatusBadge.jsx';
import Modal from '../components/common/Modal.jsx';
import {
  BackIcon,
  DownloadIcon,
  ExpandIcon,
  PlusIcon,
  RefreshIcon,
  RotateIcon,
  TrashIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from '../components/common/Icons.jsx';
import { SkeletonRecordDetail } from '../components/common/Skeletons.jsx';
import { useToast } from '../components/common/ToastContext.jsx';

const FIELD_GROUPS = [
  {
    title: 'Section A — Crew Details',
    fields: [
      { key: 'full_name', label: 'Full Name', required: true },
      { key: 'position', label: 'Position', required: true },
      { key: 'nationality', label: 'Nationality', required: true },
      { key: 'date_of_birth', label: 'Date of Birth', required: true, placeholder: 'YYYY-MM-DD' },
      { key: 'passport_number', label: 'Passport Number', required: true },
      { key: 'passport_expiration_date', label: 'Passport Expiration Date', required: true, placeholder: 'YYYY-MM-DD' },
    ],
  },
  {
    title: 'Section B — Vessel & Embarkation Details',
    fields: [
      { key: 'cruise_line', label: 'Cruise Line / Client', required: false },
      { key: 'vessel_name', label: 'Vessel Name', required: true },
      { key: 'arrival_date', label: 'Arrival Date', required: true, placeholder: 'YYYY-MM-DD' },
      { key: 'embarkation_date', label: 'Joining / Embarkation Date', required: true, placeholder: 'YYYY-MM-DD' },
    ],
  },
  {
    title: 'Section C — Hotel & Stay Details',
    fields: [
      { key: 'hotel_name', label: 'Hotel Name', required: false },
      { key: 'reason_for_stay', label: 'Reason for Stay', required: false },
      { key: 'transportation_provider', label: 'Transportation Provider', required: false, full: true },
    ],
  },
  {
    title: 'Section E — Issuer & Contact Details',
    fields: [
      { key: 'issuer_address', label: 'Issuer Address', required: false, full: true },
      { key: 'issuer_phone', label: 'Issuer Phone', required: false },
      { key: 'issuer_email', label: 'Issuer Email', required: false, type: 'email' },
    ],
  },
];

function statusChipLabel(s) {
  const map = {
    extracted: 'Extracted',
    verified: 'Verified',
    corrected: 'Corrected',
    manually_entered: 'Manually entered',
    missing: 'Missing',
    needs_correction: 'Needs correction',
    not_extracted: 'Not Extracted',
  };
  return map[s] || s || 'Not Extracted';
}

function hydrateForm(rec) {
  const obj = {};
  FIELD_GROUPS.forEach((g) => {
    g.fields.forEach((f) => {
      obj[f.key] = rec[f.key] || '';
    });
  });
  obj.enclosed_passport_copy = Boolean(rec.enclosed_passport_copy);
  obj.enclosed_travel_itinerary = Boolean(rec.enclosed_travel_itinerary);
  obj.enclosed_hotel_reservation = Boolean(rec.enclosed_hotel_reservation);
  obj.enclosed_notes = rec.enclosed_notes || '';
  return obj;
}

export default function RecordDetailPage({ recordId, user, onNavigate }) {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState(null);
  const [form, setForm] = useState({});
  const [flights, setFlights] = useState([]);
  const [liveErrors, setLiveErrors] = useState({});

  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [page, setPage] = useState(1);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);

  const [busyAction, setBusyAction] = useState('');
  const [commentText, setCommentText] = useState('');
  const [modalMode, setModalMode] = useState(null); // 'approve' | 'override' | 'reject'
  const [modalText, setModalText] = useState('');

  const applyRecordData = useCallback((updated) => {
    setData(updated);
    setForm(hydrateForm(updated.record));
    setFlights((updated.flights || []).map((f) => ({ ...f })));
    setLiveErrors({});
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setImgLoaded(false);
    setZoom(1);
    setRotation(0);
    setPage(1);
    withMinSkeleton(api.get(`/api/records/${recordId}`), 360)
      .then((res) => { if (active) applyRecordData(res); })
      .catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [recordId, applyRecordData]);

  const errMap = useMemo(() => {
    const map = {};
    if (data && data.validation && data.validation.issues) {
      data.validation.issues.forEach((i) => {
        if (i.severity === 'error' && !map[i.field]) map[i.field] = i.message;
      });
    }
    return { ...map, ...liveErrors };
  }, [data, liveErrors]);

  const handleFieldChange = (key, value) => {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      const live = validateClientSide(next, flights);
      setLiveErrors((prevErr) => ({ ...prevErr, [key]: live.errors[key] || '' }));
      return next;
    });
  };

  const handleFlightChange = (idx, key, value) => {
    setFlights((prev) =>
      prev.map((leg, i) => {
        if (i !== idx) return leg;
        const next = { ...leg, [key]: value };
        if (next.source === 'extracted') next.source = 'corrected';
        return next;
      })
    );
  };

  const buildPayload = () => ({
    ...form,
    flights: flights.map((f) => ({ ...f })),
  });

  const saveDraftSilent = async () => {
    const updated = await api.patch(`/api/records/${recordId}`, buildPayload());
    applyRecordData(updated);
    return updated;
  };

  const handleSave = async () => {
    setBusyAction('save');
    try {
      await saveDraftSilent();
      showToast('Draft saved. Original OCR values preserved.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusyAction('');
    }
  };

  const handleVerify = async () => {
    setBusyAction('verify');
    try {
      await saveDraftSilent();
      const updated = await api.post(`/api/records/${recordId}/verify`, {
        comments: 'Fields verified against source document.',
      });
      applyRecordData(updated);
      showToast('Record marked as Verified.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusyAction('');
    }
  };

  const handleRetryOcr = async () => {
    if (!data) return;
    setBusyAction('retry');
    try {
      await api.post(`/api/documents/${data.record.document_id}/extract`);
      const updated = await withMinSkeleton(api.get(`/api/records/${recordId}`), 360);
      applyRecordData(updated);
      showToast('OCR extraction succeeded.', 'success');
    } catch (err) {
      showToast(err.message, 'error', 6000);
    } finally {
      setBusyAction('');
    }
  };

  const handleApproveClick = async () => {
    setBusyAction('approve');
    try {
      const updated = await saveDraftSilent();
      setModalText('');
      if (!updated.validation.valid_for_approval) {
        setModalMode('override');
      } else {
        setModalMode('approve');
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusyAction('');
    }
  };

  const confirmApprove = async () => {
    try {
      const updated = await api.post(`/api/records/${recordId}/approve`, { comments: modalText.trim() });
      applyRecordData(updated);
      setModalMode(null);
      showToast('Record approved and logged in audit trail.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const confirmOverride = async () => {
    const reason = modalText.trim();
    if (!reason) {
      showToast('Override reason is required.', 'warning');
      return;
    }
    try {
      const updated = await api.post(`/api/records/${recordId}/approve`, {
        override: true,
        override_reason: reason,
      });
      applyRecordData(updated);
      setModalMode(null);
      showToast('Record approved with documented override.', 'warning');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const confirmReject = async () => {
    const reason = modalText.trim();
    if (!reason) {
      showToast('Rejection reason is required.', 'warning');
      return;
    }
    try {
      const updated = await api.post(`/api/records/${recordId}/reject`, { comments: reason });
      applyRecordData(updated);
      setModalMode(null);
      showToast('Record rejected.', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleReopen = async () => {
    setBusyAction('reopen');
    try {
      const updated = await api.post(`/api/records/${recordId}/reopen`, {
        comments: 'Reopened for operator edits.',
      });
      applyRecordData(updated);
      showToast('Record reopened for review.', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusyAction('');
    }
  };

  const handleAddComment = async () => {
    const txt = commentText.trim();
    if (!txt) return;
    try {
      const updated = await api.post(`/api/records/${recordId}/comments`, { comment: txt });
      applyRecordData(updated);
      setCommentText('');
      showToast('Comment added to audit history.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  if (loading) return <SkeletonRecordDetail />;
  if (error || !data) {
    return (
      <>
        <div className="info-banner error">Unable to load record: {error || 'Not found'}</div>
        <button type="button" className="btn btn-secondary" onClick={() => onNavigate('/records')}>
          Back to Records
        </button>
      </>
    );
  }

  const rec = data.record;
  const val = data.validation;
  const isLocked = rec.review_status === 'APPROVED';
  const isImage = String(rec.mime_type || '').startsWith('image/');
  const fileUrl = `${API_BASE}/api/documents/${rec.document_id}/file`;
  const canOverrideOrReopen = user.role === 'admin' || user.role === 'reviewer';
  const hw = rec.handwritten && typeof rec.handwritten === 'object' ? rec.handwritten : {};
  const hwKeys = Object.keys(hw);

  const renderGroup = (group) => (
    <div key={group.title} className="card mb-3">
      <div className="card-header">
        <h3 className="card-title">{group.title}</h3>
      </div>
      <div className="card-body">
        <div className="form-grid">
          {group.fields.map((f) => {
            const curVal = form[f.key] ?? '';
            const origVal = (rec.original_ocr_values || {})[f.key] || '';
            const fStatus = (val.field_statuses || {})[f.key] || (curVal ? 'extracted' : 'not_extracted');
            const errMsg = errMap[f.key] || '';
            const changedFromOcr = origVal && curVal !== origVal;
            return (
              <div key={f.key} className={`form-group ${f.full ? 'full' : ''}`}>
                <label className="form-label" htmlFor={`fld-${f.key}`}>
                  <span>{f.label} {f.required ? <span className="req-star">*</span> : null}</span>
                  <span className={`status-chip ${fStatus}`}>{statusChipLabel(fStatus)}</span>
                </label>
                <input
                  className={`form-control ${errMsg ? 'has-error' : ''}`}
                  id={`fld-${f.key}`}
                  name={f.key}
                  type={f.type || 'text'}
                  value={curVal}
                  placeholder={f.placeholder || (origVal ? '' : 'Not Extracted — enter manually')}
                  disabled={isLocked}
                  onChange={(e) => handleFieldChange(f.key, e.target.value)}
                />
                {errMsg ? <div className="field-error" style={{ display: 'block' }}>{errMsg}</div> : null}
                {changedFromOcr ? (
                  <div className="field-origin">Original OCR: <span className="mono">{origVal}</span></div>
                ) : (!origVal && curVal ? (
                  <div className="field-origin">Not in original OCR (manually entered)</div>
                ) : null)}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <div className="detail-action-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('/records')}>
            <BackIcon /> Back
          </button>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 16, color: 'var(--navy-900)' }}>{rec.full_name || rec.original_filename}</strong>
              <StatusBadge code={rec.review_status} />
              {rec.is_demo ? <span className="badge badge-demo">Demo POC</span> : null}
              {rec.override_used ? <span className="badge badge-amber">Override Used</span> : null}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {rec.original_filename} · {rec.vessel_name || 'No vessel'} · Confidence:{' '}
              {rec.confidence_score !== null && rec.confidence_score !== undefined
                ? `${rec.confidence_score}%`
                : 'Not provided by API'}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {rec.ocr_status === 'FAILED' ? (
            <button type="button" className="btn btn-secondary" disabled={busyAction === 'retry'} onClick={handleRetryOcr}>
              <RefreshIcon /> {busyAction === 'retry' ? 'Retrying...' : 'Retry OCR'}
            </button>
          ) : null}
          {!isLocked ? (
            <>
              <button type="button" className="btn btn-secondary" disabled={busyAction === 'save'} onClick={handleSave}>
                Save Draft
              </button>
              <button type="button" className="btn btn-secondary" disabled={busyAction === 'verify'} onClick={handleVerify}>
                Mark Verified
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => { setModalText(''); setModalMode('reject'); }}
              >
                Reject
              </button>
              <button type="button" className="btn btn-success" disabled={busyAction === 'approve'} onClick={handleApproveClick}>
                Approve Record
              </button>
            </>
          ) : canOverrideOrReopen ? (
            <button type="button" className="btn btn-secondary" disabled={busyAction === 'reopen'} onClick={handleReopen}>
              Reopen Record
            </button>
          ) : null}
        </div>
      </div>

      {val.error_count > 0 ? (
        <div className="info-banner error">
          <div>
            <strong>Validation Alert:</strong> {val.error_count} mandatory or format error(s) must be resolved before standard approval.
            {val.warning_count > 0 ? ` (${val.warning_count} warning(s))` : ''}
          </div>
        </div>
      ) : val.warning_count > 0 ? (
        <div className="info-banner warning">
          <div>
            <strong>Review Notice:</strong> {val.warning_count} warning(s) —{' '}
            {val.issues.filter((i) => i.severity === 'warning').map((i) => i.message).join(' · ')}
          </div>
        </div>
      ) : null}

      <div className="workspace-split">
        <div className="card viewer-sticky">
          <div className="viewer-toolbar">
            <div
              style={{
                fontSize: 12.5,
                fontWeight: 600,
                color: 'var(--navy-900)',
                maxWidth: 180,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
              title={rec.original_filename}
            >
              {rec.original_filename}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
              {isImage ? (
                <>
                  <button type="button" className="btn btn-secondary btn-sm" title="Zoom Out" onClick={() => setZoom((z) => Math.max(0.4, +(z - 0.2).toFixed(2)))}>
                    <ZoomOutIcon />
                  </button>
                  <span className="mono" style={{ padding: '0 4px' }}>{Math.round(zoom * 100)}%</span>
                  <button type="button" className="btn btn-secondary btn-sm" title="Zoom In" onClick={() => setZoom((z) => Math.min(3, +(z + 0.2).toFixed(2)))}>
                    <ZoomInIcon />
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" title="Fit to screen" onClick={() => { setZoom(1); setRotation(0); }}>
                    Fit
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" title="Rotate 90°" onClick={() => setRotation((r) => (r + 90) % 360)}>
                    <RotateIcon />
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    Prev
                  </button>
                  <span className="mono" style={{ padding: '0 4px' }}>Pg {page}/{rec.page_count || 1}</span>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPage((p) => Math.min(rec.page_count || 1, p + 1))}>
                    Next
                  </button>
                </>
              )}
              <button type="button" className="btn btn-secondary btn-sm" title="Full-screen preview" onClick={() => setFullscreenOpen(true)}>
                <ExpandIcon />
              </button>
              <a className="btn btn-secondary btn-sm" href={`${fileUrl}?download=1`} title="Download original">
                <DownloadIcon />
              </a>
            </div>
          </div>
          <div className="viewer-canvas">
            {isImage ? (
              <>
                {!imgLoaded ? <div style={{ width: '100%', maxWidth: 640, height: 620 }} className="skel skel-rect" /> : null}
                <img
                  src={fileUrl}
                  alt={rec.original_filename}
                  style={{
                    display: imgLoaded ? 'block' : 'none',
                    width: '100%',
                    maxWidth: 640,
                    transform: `scale(${zoom}) rotate(${rotation}deg)`,
                  }}
                  onLoad={() => setImgLoaded(true)}
                  onError={() => setImgLoaded(true)}
                />
              </>
            ) : (
              <iframe src={`${fileUrl}#page=${page}`} title={rec.original_filename} />
            )}
          </div>
        </div>

        <div>
          <form onSubmit={(e) => e.preventDefault()}>
            {renderGroup(FIELD_GROUPS[0])}
            {renderGroup(FIELD_GROUPS[1])}
            {renderGroup(FIELD_GROUPS[2])}

            <div className="card mb-3">
              <div className="card-header">
                <div>
                  <h3 className="card-title">Section D — Flight Details</h3>
                  <div className="card-subtitle">Multi-leg crew itinerary (add, edit, or remove legs)</div>
                </div>
                {!isLocked ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      setFlights((prev) => [
                        ...prev,
                        { flight_number: '', travel_date: '', origin: '', destination: '', depart_time: '', arrive_time: '', source: 'manual' },
                      ])
                    }
                  >
                    <PlusIcon /> Add Leg
                  </button>
                ) : null}
              </div>
              <div className="table-wrap">
                <table className="data-table" style={{ fontSize: 12.5 }}>
                  <thead>
                    <tr>
                      <th>Flight #</th>
                      <th>Travel Date</th>
                      <th>From</th>
                      <th>To</th>
                      <th>Depart</th>
                      <th>Arrive</th>
                      {!isLocked ? <th /> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {flights.length === 0 ? (
                      <tr>
                        <td colSpan={isLocked ? 6 : 7}>
                          <div className="state-box" style={{ padding: 18 }}>No flight legs recorded.</div>
                        </td>
                      </tr>
                    ) : (
                      flights.map((leg, i) => (
                        <tr key={i}>
                          <td><input className="form-control" value={leg.flight_number || ''} disabled={isLocked} style={{ minWidth: 80, padding: '4px 6px' }} onChange={(e) => handleFlightChange(i, 'flight_number', e.target.value)} /></td>
                          <td><input className="form-control" value={leg.travel_date || ''} disabled={isLocked} style={{ minWidth: 105, padding: '4px 6px' }} onChange={(e) => handleFlightChange(i, 'travel_date', e.target.value)} /></td>
                          <td><input className="form-control" value={leg.origin || ''} disabled={isLocked} style={{ width: 62, padding: '4px 6px', textTransform: 'uppercase' }} onChange={(e) => handleFlightChange(i, 'origin', e.target.value)} /></td>
                          <td><input className="form-control" value={leg.destination || ''} disabled={isLocked} style={{ width: 62, padding: '4px 6px', textTransform: 'uppercase' }} onChange={(e) => handleFlightChange(i, 'destination', e.target.value)} /></td>
                          <td><input className="form-control" value={leg.depart_time || ''} disabled={isLocked} style={{ width: 68, padding: '4px 6px' }} onChange={(e) => handleFlightChange(i, 'depart_time', e.target.value)} /></td>
                          <td><input className="form-control" value={leg.arrive_time || ''} disabled={isLocked} style={{ width: 68, padding: '4px 6px' }} onChange={(e) => handleFlightChange(i, 'arrive_time', e.target.value)} /></td>
                          {!isLocked ? (
                            <td>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                title="Remove leg"
                                onClick={() => setFlights((prev) => prev.filter((_, idx) => idx !== i))}
                              >
                                <TrashIcon />
                              </button>
                            </td>
                          ) : null}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {renderGroup(FIELD_GROUPS[3])}

            <div className="card mb-3">
              <div className="card-header">
                <div>
                  <h3 className="card-title">Section F — Enclosed Documents</h3>
                  <div className="card-subtitle">Manual operator tracking — NOT independently verified by Letter of Guarantee text</div>
                </div>
              </div>
              <div className="card-body">
                <div className="form-grid" style={{ gridTemplateColumns: 'repeat(3,minmax(0,1fr))' }}>
                  <label className="check-row">
                    <input type="checkbox" checked={Boolean(form.enclosed_passport_copy)} disabled={isLocked} onChange={(e) => setForm((p) => ({ ...p, enclosed_passport_copy: e.target.checked }))} />
                    Passport Copy
                  </label>
                  <label className="check-row">
                    <input type="checkbox" checked={Boolean(form.enclosed_travel_itinerary)} disabled={isLocked} onChange={(e) => setForm((p) => ({ ...p, enclosed_travel_itinerary: e.target.checked }))} />
                    Travel Itinerary
                  </label>
                  <label className="check-row">
                    <input type="checkbox" checked={Boolean(form.enclosed_hotel_reservation)} disabled={isLocked} onChange={(e) => setForm((p) => ({ ...p, enclosed_hotel_reservation: e.target.checked }))} />
                    Confirmed Hotel Reservation
                  </label>
                </div>
                <div className="form-group mt-3">
                  <label className="form-label" htmlFor="enc-notes">Attachment / Transfer Contact Notes</label>
                  <textarea
                    className="form-control"
                    id="enc-notes"
                    rows={2}
                    placeholder="Record manual verification notes or joining contacts..."
                    disabled={isLocked}
                    value={form.enclosed_notes || ''}
                    onChange={(e) => setForm((p) => ({ ...p, enclosed_notes: e.target.value }))}
                  />
                </div>
              </div>
            </div>
          </form>

          <div className="card mb-3">
            <div className="card-header"><h3 className="card-title">Handwritten Content</h3></div>
            <div className="card-body">
              {hwKeys.length === 0 ? (
                <div className="text-muted">No handwritten values detected.</div>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead><tr><th>Region / Key</th><th>Detected Value</th></tr></thead>
                    <tbody>
                      {hwKeys.map((k) => (
                        <tr key={k}>
                          <td className="mono">{k}</td>
                          <td>{typeof hw[k] === 'object' ? JSON.stringify(hw[k]) : String(hw[k])}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="card mb-3">
            <div className="card-header"><h3 className="card-title">Review Comments</h3></div>
            <div className="card-body">
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="form-control"
                  placeholder="Add an operator review comment..."
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleAddComment(); }}
                />
                <button type="button" className="btn btn-secondary" onClick={handleAddComment}>
                  Add Comment
                </button>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Immutable Audit History</h3>
                <div className="card-subtitle">Append-only activity log capturing uploads, OCR events, edits, and approvals</div>
              </div>
            </div>
            <div className="card-body">
              {(data.audit_logs || []).length === 0 ? (
                <div className="text-muted">No audit events recorded.</div>
              ) : (
                <div className="timeline">
                  {data.audit_logs.map((a, idx) => (
                    <div key={a.id || idx} className="timeline-item">
                      <div className="timeline-head">
                        <span>
                          {a.action.replace(/_/g, ' ')}
                          {a.field_name ? <> · <span className="mono">{a.field_name}</span></> : null}
                        </span>
                        <span className="timeline-meta">{formatDateTime(a.created_at)}</span>
                      </div>
                      <div className="timeline-meta">By {a.actor_name}</div>
                      {(a.previous_value !== null || a.new_value !== null) && (a.previous_value || a.new_value) ? (
                        <div style={{ fontSize: 12, marginTop: 2 }}>
                          {a.previous_value ? <><span className="text-muted">{a.previous_value}</span> → </> : null}
                          <strong>{a.new_value || '(empty)'}</strong>
                        </div>
                      ) : null}
                      {a.comments ? (
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>{a.comments}</div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <Modal
        open={fullscreenOpen}
        title={rec.original_filename}
        fullscreen
        onClose={() => setFullscreenOpen(false)}
      >
        {isImage ? (
          <div style={{ textAlign: 'center' }}>
            <img src={fileUrl} style={{ maxWidth: '100%', height: 'auto' }} alt={rec.original_filename} />
          </div>
        ) : (
          <iframe src={fileUrl} style={{ width: '100%', height: '100%', border: 'none' }} title={rec.original_filename} />
        )}
      </Modal>

      <Modal
        open={modalMode === 'override'}
        title="Mandatory Fields Missing"
        onClose={() => setModalMode(null)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setModalMode(null)}>
              Close
            </button>
            {canOverrideOrReopen ? (
              <button type="button" className="btn btn-danger" onClick={confirmOverride}>
                Approve with Override
              </button>
            ) : null}
          </>
        }
      >
        <div className="info-banner error">
          <div>Standard approval is blocked until all mandatory validation errors are resolved:</div>
        </div>
        <ul style={{ margin: '8px 0 12px 18px', fontSize: 13, color: 'var(--red-700)' }}>
          {val.issues.filter((i) => i.severity === 'error').map((i, idx) => (
            <li key={idx}>{i.message}</li>
          ))}
        </ul>
        {canOverrideOrReopen ? (
          <div className="form-group">
            <label className="form-label">Authorized Override Reason (Reviewer / Admin only)</label>
            <textarea
              className="form-control"
              rows={2}
              placeholder="Document why approval is proceeding with incomplete fields..."
              value={modalText}
              onChange={(e) => setModalText(e.target.value)}
            />
          </div>
        ) : (
          <p className="text-muted" style={{ fontSize: 12.5 }}>
            Complete the missing fields above, or ask a Reviewer/Administrator for an authorized override.
          </p>
        )}
      </Modal>

      <Modal
        open={modalMode === 'approve'}
        title="Confirm Record Approval"
        onClose={() => setModalMode(null)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setModalMode(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-success" onClick={confirmApprove}>
              Confirm Approval
            </button>
          </>
        }
      >
        <p>Approve <strong>{rec.full_name}</strong> for vessel <strong>{rec.vessel_name}</strong>?</p>
        <p className="text-muted" style={{ fontSize: 12.5 }}>
          Approving locks the record, records your reviewer identity ({user.full_name}), and logs an immutable audit entry.
        </p>
        <div className="form-group mt-2">
          <label className="form-label">Approval Comments (optional)</label>
          <textarea
            className="form-control"
            rows={2}
            placeholder="Approved internally for port immigration submission."
            value={modalText}
            onChange={(e) => setModalText(e.target.value)}
          />
        </div>
      </Modal>

      <Modal
        open={modalMode === 'reject'}
        title="Reject Record"
        onClose={() => setModalMode(null)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setModalMode(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-danger" onClick={confirmReject}>
              Reject
            </button>
          </>
        }
      >
        <div className="form-group">
          <label className="form-label">Rejection Reason *</label>
          <textarea
            className="form-control"
            rows={3}
            placeholder="Explain what is invalid or missing..."
            value={modalText}
            onChange={(e) => setModalText(e.target.value)}
          />
        </div>
      </Modal>
    </>
  );
}
