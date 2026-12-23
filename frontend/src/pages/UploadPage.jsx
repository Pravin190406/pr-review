import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';
import { formatBytes, formatDateTime, withMinSkeleton } from '../utils/format.js';
import StatusBadge from '../components/common/StatusBadge.jsx';
import Modal from '../components/common/Modal.jsx';
import { EyeIcon, PlusIcon, RecordsIcon, RefreshIcon, UploadIcon } from '../components/common/Icons.jsx';
import { SkeletonTableRows } from '../components/common/Skeletons.jsx';
import { useToast } from '../components/common/ToastContext.jsx';

const MAX_BYTES = 25 * 1024 * 1024;
const ALLOWED_EXT = /\.(pdf|png|jpe?g)$/i;

export default function UploadPage({ onNavigate }) {
  const { showToast } = useToast();
  const fileInputRef = useRef(null);
  const nextIdRef = useRef(1);

  const [autoExtract, setAutoExtract] = useState(true);
  const [dragover, setDragover] = useState(false);
  const [queue, setQueue] = useState([]);
  const [serverDocs, setServerDocs] = useState([]);
  const [serverLoading, setServerLoading] = useState(true);
  const [serverError, setServerError] = useState('');
  const [retryingDocId, setRetryingDocId] = useState(null);
  const [dupModal, setDupModal] = useState(null);

  const loadServerDocs = useCallback(async (showSkeleton = true) => {
    if (showSkeleton) setServerLoading(true);
    setServerError('');
    try {
      const res = await (showSkeleton
        ? withMinSkeleton(api.get('/api/documents?limit=25'), 360)
        : api.get('/api/documents?limit=25'));
      setServerDocs(res.items || []);
    } catch (err) {
      setServerError(err.message);
    } finally {
      setServerLoading(false);
    }
  }, []);

  useEffect(() => {
    loadServerDocs(true);
  }, [loadServerDocs]);

  const updateItem = (qid, patch) => {
    setQueue((prev) => prev.map((it) => (it.qid === qid ? { ...it, ...patch } : it)));
  };

  const processItem = async (item, { allowDuplicate = false, retryOnly = false } = {}) => {
    updateItem(item.qid, { canRetry: false, duplicateOf: null, note: '', uploading: true, progress: 10 });

    try {
      if (retryOnly && item.documentId) {
        updateItem(item.qid, { status: 'AUTHENTICATING', progress: 60 });
        const ext = await api.post(`/api/documents/${item.documentId}/extract`);
        updateItem(item.qid, {
          uploading: false,
          recordId: ext.record_id,
          status: ext.processing_status,
          note: `Extracted in ${ext.processing_time_ms} ms.`,
        });
        showToast(`Extraction completed for ${item.file.name}.`, 'success');
      } else {
        updateItem(item.qid, { status: 'UPLOADED' });
        const res = await api.uploadDocument(item.file, {
          allowDuplicate,
          autoExtract,
          onProgress: (p) => {
            updateItem(item.qid, {
              progress: Math.max(10, p),
              ...(p >= 100 && autoExtract ? { status: 'EXTRACTING' } : {}),
            });
          },
        });
        const basePatch = {
          uploading: false,
          documentId: res.document_id,
          recordId: res.record_id,
        };
        if (res.extraction) {
          if (res.extraction.success) {
            updateItem(item.qid, {
              ...basePatch,
              status: res.extraction.processing_status,
              note: `Extracted in ${res.extraction.processing_time_ms} ms.`,
            });
            showToast(`${item.file.name} processed successfully.`, 'success');
          } else {
            const errNote = res.extraction.error || 'Emphas OCR extraction failed.';
            updateItem(item.qid, {
              ...basePatch,
              status: 'FAILED',
              canRetry: true,
              note: errNote,
            });
            showToast(`OCR failed for ${item.file.name}: ${errNote}`, 'error', 6000);
          }
        } else {
          updateItem(item.qid, {
            ...basePatch,
            status: 'WAITING_FOR_EXTRACTION',
            canRetry: true,
            note: 'Uploaded. Click Retry to trigger OCR extraction.',
          });
          showToast(`${item.file.name} uploaded.`, 'info');
        }
      }
    } catch (err) {
      if (err.status === 409 && err.data && err.data.duplicate_warning) {
        updateItem(item.qid, {
          uploading: false,
          status: 'UPLOADED',
          duplicateOf: err.data.existing_document,
          note: err.message,
        });
        setDupModal({ item, message: err.message, existing: err.data.existing_document });
      } else if (err.status === 502 && err.data && err.data.document_id) {
        const errNote = err.data.error || err.message;
        updateItem(item.qid, {
          uploading: false,
          documentId: err.data.document_id,
          recordId: err.data.record_id,
          status: 'FAILED',
          canRetry: true,
          note: errNote,
        });
        showToast(`OCR failed for ${item.file.name}: ${errNote}`, 'error', 6000);
      } else {
        const errNote = err.message || 'Upload failed.';
        updateItem(item.qid, {
          uploading: false,
          status: 'FAILED',
          note: errNote,
          canRetry: Boolean(item.documentId),
        });
        showToast(errNote, 'error', 5000);
      }
    }
    loadServerDocs(false);
  };

  const handleFiles = (fileList) => {
    const files = Array.from(fileList || []);
    files.forEach((file) => {
      const qid = nextIdRef.current++;
      if (!ALLOWED_EXT.test(file.name)) {
        setQueue((prev) => [
          { qid, file, status: 'FAILED', note: 'Unsupported format. Only PDF, PNG, and JPG are allowed.', uploading: false },
          ...prev,
        ]);
        showToast(`Rejected ${file.name}: unsupported format.`, 'warning');
        return;
      }
      if (file.size > MAX_BYTES) {
        setQueue((prev) => [
          { qid, file, status: 'FAILED', note: 'File exceeds the 25 MB maximum upload size.', uploading: false },
          ...prev,
        ]);
        showToast(`Rejected ${file.name}: exceeds 25 MB limit.`, 'warning');
        return;
      }
      const item = { qid, file, status: 'WAITING_FOR_EXTRACTION', progress: 0, uploading: false, note: '' };
      setQueue((prev) => [item, ...prev]);
      processItem(item);
    });
  };

  const handleServerRetry = async (docId) => {
    setRetryingDocId(docId);
    try {
      const r = await api.post(`/api/documents/${docId}/extract`);
      showToast('Extraction completed successfully.', 'success');
      if (r.record_id) onNavigate(`/records/${r.record_id}`);
    } catch (err) {
      showToast(err.message || 'Retry failed.', 'error', 6000);
    } finally {
      setRetryingDocId(null);
      loadServerDocs(false);
    }
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Smart Document Upload</h1>
          <p className="page-subtitle">Upload Letters of Guarantee (PDF, PNG, JPG up to 25 MB) for backend Emphas OCR extraction</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-secondary" onClick={() => onNavigate('/records')}>
            <RecordsIcon /> View Extracted Records
          </button>
        </div>
      </div>

      <div className="card mb-3">
        <div className="card-body">
          <div
            className={`dropzone ${dragover ? 'dragover' : ''}`}
            tabIndex={0}
            onClick={() => fileInputRef.current && fileInputRef.current.click()}
            onDragEnter={(e) => { e.preventDefault(); setDragover(true); }}
            onDragOver={(e) => { e.preventDefault(); setDragover(true); }}
            onDragLeave={(e) => { e.preventDefault(); setDragover(false); }}
            onDrop={(e) => {
              e.preventDefault();
              setDragover(false);
              handleFiles(e.dataTransfer.files);
            }}
          >
            <div style={{ color: 'var(--navy-700)' }}>
              <UploadIcon width={36} height={36} />
            </div>
            <h3>Drag &amp; drop Letter of Guarantee files here</h3>
            <p>Supports multiple PDF, PNG, or JPG files · Maximum 25 MB per file</p>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
              style={{ display: 'none' }}
              onChange={(e) => {
                handleFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="btn btn-primary"
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current && fileInputRef.current.click();
              }}
            >
              <PlusIcon /> Browse Files
            </button>
          </div>

          <div className="extract-chips-row">
            <span>Auto-extracted fields:</span>
            <span className="extract-chip">Crew Name &amp; Position</span>
            <span className="extract-chip">DOB &amp; Passport #</span>
            <span className="extract-chip">Vessel &amp; Embarkation</span>
            <span className="extract-chip">Flight Itinerary Legs</span>
            <span className="extract-chip">Hotel &amp; Transport</span>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
              marginTop: 14,
              fontSize: 12.5,
              color: 'var(--text-secondary)',
            }}
          >
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={autoExtract}
                onChange={(e) => setAutoExtract(e.target.checked)}
              />
              Automatically trigger Emphas OCR extraction after upload
            </label>
            <span className="text-muted">Fields not returned by OCR are flagged for manual entry</span>
          </div>
        </div>
      </div>

      <div className="card mb-3">
        <div className="card-header">
          <div>
            <h2 className="card-title">Session Upload Queue</h2>
            <div className="card-subtitle">Live upload progress and Emphas API processing stages</div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setQueue((prev) => prev.filter((it) => it.uploading || it.status === 'FAILED'))}
          >
            Clear Completed
          </button>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>File Name</th>
                <th>File Type</th>
                <th>Size</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {queue.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="state-box">No files queued in this session. Drag and drop files above to begin.</div>
                  </td>
                </tr>
              ) : (
                queue.map((item) => (
                  <tr key={item.qid}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{item.file.name}</div>
                      {item.note ? (
                        <div style={{ fontSize: 11.5, color: item.status === 'FAILED' ? 'var(--red-700)' : 'var(--text-muted)' }}>
                          {item.note}
                        </div>
                      ) : null}
                      {item.uploading ? (
                        <div className="progress-bar mt-2">
                          <div className="progress-bar-fill" style={{ width: `${item.progress}%` }} />
                        </div>
                      ) : null}
                    </td>
                    <td className="mono">{item.file.type || item.file.name.split('.').pop().toUpperCase()}</td>
                    <td>{formatBytes(item.file.size)}</td>
                    <td><StatusBadge code={item.status} /></td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {item.recordId ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onNavigate(`/records/${item.recordId}`)}
                        >
                          Open Record
                        </button>
                      ) : null}{' '}
                      {item.canRetry ? (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => processItem(item, { retryOnly: true })}
                        >
                          <RefreshIcon /> Retry
                        </button>
                      ) : null}{' '}
                      {item.duplicateOf ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => processItem(item, { allowDuplicate: true })}
                        >
                          Upload Anyway
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Recent Uploaded Documents</h2>
            <div className="card-subtitle">Persisted server history (including retryable failed extractions)</div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => loadServerDocs(true)}>
            <RefreshIcon /> Refresh
          </button>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>File Name</th>
                <th>File Type</th>
                <th>Size</th>
                <th>Status</th>
                <th>Uploaded</th>
                <th style={{ textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {serverLoading ? (
                <SkeletonTableRows cols={6} rows={5} />
              ) : serverError ? (
                <tr>
                  <td colSpan={6}>
                    <div className="info-banner error" style={{ margin: 12 }}>{serverError}</div>
                  </td>
                </tr>
              ) : serverDocs.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <div className="state-box">No documents in database yet.</div>
                  </td>
                </tr>
              ) : (
                serverDocs.map((doc) => (
                  <tr key={doc.id}>
                    <td>
                      <div style={{ fontWeight: 500 }}>
                        {doc.original_filename}{' '}
                        {doc.is_demo ? <span className="badge badge-demo">Demo</span> : null}
                      </div>
                      {doc.processing_error ? (
                        <div style={{ fontSize: 11.5, color: 'var(--red-700)' }}>{doc.processing_error}</div>
                      ) : null}
                    </td>
                    <td className="mono">{doc.mime_type}</td>
                    <td>{formatBytes(doc.file_size)}</td>
                    <td><StatusBadge code={doc.processing_status} /></td>
                    <td>{formatDateTime(doc.created_at)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {(doc.processing_status === 'FAILED' || doc.processing_status === 'WAITING_FOR_EXTRACTION') ? (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={retryingDocId === doc.id}
                          onClick={() => handleServerRetry(doc.id)}
                        >
                          <RefreshIcon /> {retryingDocId === doc.id ? 'Retrying...' : 'Retry OCR'}
                        </button>
                      ) : null}{' '}
                      {doc.record_id ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onNavigate(`/records/${doc.record_id}`)}
                        >
                          <EyeIcon /> View
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={Boolean(dupModal)}
        title="Duplicate Document Detected"
        onClose={() => setDupModal(null)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDupModal(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                const target = dupModal.item;
                setDupModal(null);
                processItem(target, { allowDuplicate: true });
              }}
            >
              Upload Copy Anyway
            </button>
          </>
        }
      >
        {dupModal ? (
          <>
            <p>{dupModal.message}</p>
            <p className="text-muted">
              Existing file ID: #{dupModal.existing.id} ({dupModal.existing.processing_status})
            </p>
          </>
        ) : null}
      </Modal>
    </>
  );
}
