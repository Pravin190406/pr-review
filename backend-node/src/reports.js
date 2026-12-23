'use strict';

const { listRecords } = require('./records');

function dateStr(d) {
  return d.toISOString().slice(0, 10);
}

function daysAgo(days) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - days);
  return d;
}

function getVesselSummary(db) {
  const rows = db
    .prepare(
      `SELECT v.id, v.name, v.cruise_line, v.imo_number, v.berth_default, v.is_demo,
              MIN(NULLIF(r.arrival_date, '')) AS arrival_date,
              MIN(NULLIF(r.embarkation_date, '')) AS embarkation_date,
              COUNT(r.id) AS total_records,
              SUM(CASE WHEN r.review_status = 'NEEDS_REVIEW' THEN 1 ELSE 0 END) AS needs_review,
              SUM(CASE WHEN r.review_status = 'APPROVED' THEN 1 ELSE 0 END) AS approved,
              SUM(CASE WHEN r.review_status = 'VERIFIED' THEN 1 ELSE 0 END) AS verified,
              SUM(CASE WHEN r.review_status IN ('FAILED', 'REJECTED') THEN 1 ELSE 0 END) AS issues_count
       FROM vessels v
       LEFT JOIN crew_records r ON r.vessel_id = v.id
       GROUP BY v.id
       ORDER BY total_records DESC, v.name ASC`
    )
    .all();

  return rows.map((v) => {
    const total = Number(v.total_records || 0);
    const pending = Number(v.needs_review || 0);
    const verified = Number(v.verified || 0) + Number(v.approved || 0);
    const issues = Number(v.issues_count || 0);
    let readiness = 'Incomplete';
    if (total > 0 && pending === 0 && issues === 0 && verified === total) {
      readiness = 'Ready for internal review';
    } else if (issues > 0 || pending > 0) {
      readiness = 'Attention required';
    }
    return {
      ...v,
      total_records: total,
      needs_review: pending,
      verified_count: verified,
      approved: Number(v.approved || 0),
      readiness,
    };
  });
}

function getDashboardSummary(db) {
  const today = dateStr(new Date());
  const d30 = dateStr(daysAgo(29));
  const d60 = dateStr(daysAgo(59));
  const d31 = dateStr(daysAgo(30));

  const totals = db
    .prepare(
      `SELECT
         COUNT(*) AS total_docs,
         SUM(CASE WHEN is_demo = 0 THEN 1 ELSE 0 END) AS live_docs,
         SUM(CASE WHEN is_demo = 1 THEN 1 ELSE 0 END) AS demo_docs,
         SUM(CASE WHEN processing_status = 'FAILED' THEN 1 ELSE 0 END) AS failed_docs
       FROM documents`
    )
    .get();

  const recCounts = db
    .prepare(
      `SELECT
         COUNT(*) AS total_records,
         SUM(CASE WHEN review_status = 'NEEDS_REVIEW' THEN 1 ELSE 0 END) AS pending_review,
         SUM(CASE WHEN review_status = 'VERIFIED' THEN 1 ELSE 0 END) AS verified_only,
         SUM(CASE WHEN review_status = 'APPROVED' THEN 1 ELSE 0 END) AS approved_records,
         SUM(CASE WHEN review_status IN ('VERIFIED', 'APPROVED') THEN 1 ELSE 0 END) AS verified_total,
         SUM(CASE WHEN review_status = 'FAILED' THEN 1 ELSE 0 END) AS failed_records,
         SUM(CASE WHEN review_status = 'REJECTED' THEN 1 ELSE 0 END) AS rejected_records,
         SUM(CASE WHEN review_status IN ('UPLOADED', 'PROCESSING') THEN 1 ELSE 0 END) AS processing_records
       FROM crew_records`
    )
    .get();

  // Period comparisons ONLY calculated if records actually exist in the previous 30-day window
  const curDocs30 = Number(
    db.prepare('SELECT COUNT(*) AS cnt FROM documents WHERE substr(created_at,1,10) BETWEEN ? AND ?').get(d30, today).cnt || 0
  );
  const prevDocs30 = Number(
    db.prepare('SELECT COUNT(*) AS cnt FROM documents WHERE substr(created_at,1,10) BETWEEN ? AND ?').get(d60, d31).cnt || 0
  );
  const docsDeltaPct = prevDocs30 > 0 ? Math.round(((curDocs30 - prevDocs30) / prevDocs30) * 1000) / 10 : null;

  const curVer30 = Number(
    db.prepare(
      "SELECT COUNT(*) AS cnt FROM crew_records WHERE review_status IN ('VERIFIED','APPROVED') AND substr(COALESCE(verified_at, approved_at, ''),1,10) BETWEEN ? AND ?"
    ).get(d30, today).cnt || 0
  );
  const prevVer30 = Number(
    db.prepare(
      "SELECT COUNT(*) AS cnt FROM crew_records WHERE review_status IN ('VERIFIED','APPROVED') AND substr(COALESCE(verified_at, approved_at, ''),1,10) BETWEEN ? AND ?"
    ).get(d60, d31).cnt || 0
  );
  const verDeltaPct = prevVer30 > 0 ? Math.round(((curVer30 - prevVer30) / prevVer30) * 1000) / 10 : null;

  const docsToday = db
    .prepare(
      `SELECT COUNT(*) AS cnt, SUM(CASE WHEN is_demo = 0 THEN 1 ELSE 0 END) AS live_cnt
       FROM documents WHERE substr(created_at, 1, 10) = ?`
    )
    .get(today);

  const realOcr = db
    .prepare(
      `SELECT
         COUNT(*) AS total_runs,
         SUM(CASE WHEN api_status = 'success' THEN 1 ELSE 0 END) AS success_runs,
         AVG(CASE WHEN api_status = 'success' THEN processing_time_ms ELSE NULL END) AS avg_ms
       FROM extraction_results WHERE is_demo = 0`
    )
    .get();

  const realRuns = Number(realOcr.total_runs || 0);
  const ocrSuccessRate = realRuns > 0 ? Math.round((Number(realOcr.success_runs || 0) / realRuns) * 1000) / 10 : null;
  const avgProcessingMs = realOcr.avg_ms !== null && realOcr.avg_ms !== undefined ? Math.round(Number(realOcr.avg_ms)) : null;

  const activeVessels = Number(db.prepare('SELECT COUNT(*) AS cnt FROM vessels').get().cnt || 0);
  const upcomingEmbarkCount = Number(
    db.prepare("SELECT COUNT(*) AS cnt FROM crew_records WHERE embarkation_date != '' AND review_status != 'REJECTED'").get().cnt || 0
  );

  // Harmonized overview chart kept for backwards compatibility
  const uploadedCnt = Number(totals.total_docs || 0);
  const extractedCnt = Number(
    db.prepare('SELECT COUNT(DISTINCT document_id) AS cnt FROM extraction_results WHERE api_status = \'success\'').get().cnt || 0
  );

  const seenCountries = new Map();
  for (const r of db
    .prepare("SELECT DISTINCT nationality FROM crew_records WHERE TRIM(nationality) != '' ORDER BY nationality ASC")
    .all()) {
    const clean = String(r.nationality || '').trim();
    const key = clean.toLowerCase();
    if (!seenCountries.has(key)) {
      const display = clean === clean.toUpperCase() && clean.length > 3
        ? clean.charAt(0) + clean.slice(1).toLowerCase()
        : clean;
      seenCountries.set(key, display);
    }
  }
  const countries = [...seenCountries.values()].sort((a, b) => a.localeCompare(b));

  const vesselSummary = getVesselSummary(db);

  return {
    kpis: {
      total_letters: uploadedCnt,
      live_letters: Number(totals.live_docs || 0),
      demo_letters: Number(totals.demo_docs || 0),
      docs_last_30_days: curDocs30,
      docs_prev_30_days: prevDocs30,
      docs_delta_pct: docsDeltaPct,
      uploaded_today: Number(docsToday.cnt || 0),
      uploaded_today_live: Number(docsToday.live_cnt || 0),
      pending_review: Number(recCounts.pending_review || 0),
      processing_records: Number(recCounts.processing_records || 0),
      verified_records: Number(recCounts.verified_total || 0),
      verified_only: Number(recCounts.verified_only || 0),
      approved_records: Number(recCounts.approved_records || 0),
      verified_last_30_days: curVer30,
      verified_delta_pct: verDeltaPct,
      failed_records: Number(totals.failed_docs || 0),
      rejected_records: Number(recCounts.rejected_records || 0),
      active_vessels: activeVessels,
      upcoming_embarkations: upcomingEmbarkCount,
      ocr_success_rate: ocrSuccessRate,
      ocr_real_runs: realRuns,
      avg_processing_ms: avgProcessingMs,
    },
    overview_chart: [
      { label: 'Uploaded', count: uploadedCnt, color: '#4C7D66' },
      { label: 'Extracted', count: extractedCnt, color: '#087443' },
      { label: 'Pending Review', count: Number(recCounts.pending_review || 0), color: '#E5BE1B' },
      { label: 'Approved', count: Number(recCounts.approved_records || 0), color: '#075C37' },
    ],
    vessel_summary: vesselSummary,
    countries,
    has_demo_data: Number(totals.demo_docs || 0) > 0,
    last_updated: new Date().toISOString(),
  };
}

/**
 * Aggregated processing trends strictly from real SQLite timestamps.
 * Retries are NOT double-counted:
 *   - uploaded: COUNT(DISTINCT documents.id)
 *   - extracted: COUNT(DISTINCT extraction_results.document_id WHERE api_status='success')
 *   - verified: COUNT(DISTINCT crew_records.id WHERE verified_at/approved_at present)
 */
function getProcessingTrends(db, rangeParam = '30d') {
  const days = rangeParam === '7d' ? 7 : rangeParam === '90d' ? 90 : 30;
  const startDate = dateStr(daysAgo(days - 1));
  const endDate = dateStr(new Date());

  // Use daily buckets for 7d, 5-day/weekly-like buckets for 30d, monthly/bi-weekly for 90d
  const bucketRows = [];
  if (days === 7) {
    for (let i = days - 1; i >= 0; i -= 1) {
      const d = daysAgo(i);
      const iso = dateStr(d);
      const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      bucketRows.push({ from: iso, to: iso, label });
    }
  } else if (days === 30) {
    const step = 5;
    for (let i = 0; i < 6; i += 1) {
      const fromD = daysAgo((6 - i) * step - 1);
      const toD = daysAgo((5 - i) * step);
      const label = toD.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      bucketRows.push({ from: dateStr(fromD), to: dateStr(toD), label });
    }
  } else {
    const step = 15;
    for (let i = 0; i < 6; i += 1) {
      const fromD = daysAgo((6 - i) * step - 1);
      const toD = daysAgo((5 - i) * step);
      const label = toD.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      bucketRows.push({ from: dateStr(fromD), to: dateStr(toD), label });
    }
  }

  const uploadedStmt = db.prepare(
    'SELECT COUNT(DISTINCT id) AS cnt FROM documents WHERE substr(created_at,1,10) BETWEEN ? AND ?'
  );
  const extractedStmt = db.prepare(
    "SELECT COUNT(DISTINCT document_id) AS cnt FROM extraction_results WHERE api_status = 'success' AND substr(created_at,1,10) BETWEEN ? AND ?"
  );
  const verifiedStmt = db.prepare(
    "SELECT COUNT(DISTINCT id) AS cnt FROM crew_records WHERE review_status IN ('VERIFIED','APPROVED') AND substr(COALESCE(verified_at, approved_at, ''),1,10) BETWEEN ? AND ?"
  );

  const buckets = bucketRows.map((b) => ({
    label: b.label,
    from: b.from,
    to: b.to,
    uploaded: Number(uploadedStmt.get(b.from, b.to).cnt || 0),
    extracted: Number(extractedStmt.get(b.from, b.to).cnt || 0),
    verified: Number(verifiedStmt.get(b.from, b.to).cnt || 0),
  }));

  const totals = {
    uploaded: Number(uploadedStmt.get(startDate, endDate).cnt || 0),
    extracted: Number(extractedStmt.get(startDate, endDate).cnt || 0),
    verified: Number(verifiedStmt.get(startDate, endDate).cnt || 0),
  };

  // All-time unique counts for transparent note when historical demo records predate the window
  const allTime = {
    uploaded: Number(db.prepare('SELECT COUNT(DISTINCT id) AS cnt FROM documents').get().cnt || 0),
    extracted: Number(db.prepare("SELECT COUNT(DISTINCT document_id) AS cnt FROM extraction_results WHERE api_status='success'").get().cnt || 0),
    verified: Number(db.prepare("SELECT COUNT(DISTINCT id) AS cnt FROM crew_records WHERE review_status IN ('VERIFIED','APPROVED')").get().cnt || 0),
  };

  return {
    range: `${days}d`,
    start_date: startDate,
    end_date: endDate,
    buckets,
    totals,
    all_time: allTime,
    counting_rules: {
      uploaded: 'Unique documents uploaded in selected window.',
      extracted: 'Unique documents with a successful extraction (retries not double-counted).',
      verified: 'Unique crew records verified or approved in selected window.',
    },
    last_updated: new Date().toISOString(),
  };
}

function getActionCentre(db) {
  // 1. Missing mandatory information (exclude approved/rejected)
  const missingRows = db
    .prepare(
      `SELECT r.id, r.full_name, r.vessel_name, r.passport_number, r.date_of_birth,
              r.nationality, r.arrival_date, r.embarkation_date, d.original_filename
       FROM crew_records r
       JOIN documents d ON d.id = r.document_id
       WHERE r.review_status NOT IN ('APPROVED', 'REJECTED')
         AND (
           TRIM(r.passport_number) = '' OR TRIM(r.date_of_birth) = '' OR
           TRIM(r.nationality) = '' OR TRIM(r.vessel_name) = '' OR
           TRIM(r.arrival_date) = '' OR TRIM(r.embarkation_date) = ''
         )
       ORDER BY r.updated_at DESC`
    )
    .all();

  const missingDetails = missingRows.slice(0, 3).map((r) => {
    const gaps = [];
    if (!String(r.passport_number || '').trim()) gaps.push('passport #');
    if (!String(r.date_of_birth || '').trim()) gaps.push('DOB');
    if (!String(r.nationality || '').trim()) gaps.push('nationality');
    if (!String(r.vessel_name || '').trim()) gaps.push('vessel');
    return `${r.full_name || r.original_filename}: missing ${gaps.join(', ')}`;
  });

  // 2. Pending verification (NEEDS_REVIEW or EXTRACTED)
  const pendingCount = Number(
    db.prepare("SELECT COUNT(*) AS cnt FROM crew_records WHERE review_status IN ('NEEDS_REVIEW', 'EXTRACTED')").get().cnt || 0
  );
  const stuckProcessingCount = Number(
    db.prepare("SELECT COUNT(*) AS cnt FROM documents WHERE processing_status IN ('AUTHENTICATING', 'EXTRACTING')").get().cnt || 0
  );

  // 3. OCR processing failures (use exact COUNT so KPI isn't capped by LIMIT 5)
  const failedTotalCount = Number(
    db.prepare("SELECT COUNT(*) AS cnt FROM documents WHERE processing_status = 'FAILED'").get().cnt || 0
  );
  const failedDocs = db
    .prepare(
      `SELECT d.id AS document_id, d.original_filename, d.processing_error, d.created_at, r.id AS record_id
       FROM documents d
       LEFT JOIN crew_records r ON r.document_id = d.id
       WHERE d.processing_status = 'FAILED'
       ORDER BY d.updated_at DESC
       LIMIT 5`
    )
    .all();

  // 4. Upcoming embarkations requiring preparation (exact COUNT, not capped by LIMIT 4)
  const upcomingTotalCount = Number(
    db.prepare("SELECT COUNT(*) AS cnt FROM crew_records WHERE embarkation_date != '' AND review_status NOT IN ('REJECTED', 'APPROVED')").get().cnt || 0
  );
  const upcomingRows = db
    .prepare(
      `SELECT r.id AS record_id, r.full_name, r.vessel_name, r.embarkation_date, r.review_status, r.is_demo
       FROM crew_records r
       WHERE r.embarkation_date != '' AND r.review_status NOT IN ('REJECTED', 'APPROVED')
       ORDER BY r.embarkation_date ASC
       LIMIT 4`
    )
    .all();

  return {
    missing_information: {
      count: missingRows.length,
      summary: missingDetails.length
        ? missingDetails.join(' · ')
        : 'All active crew records contain required fields.',
      sample: missingRows.slice(0, 5).map((r) => ({ record_id: r.id, name: r.full_name || r.original_filename })),
    },
    pending_verification: {
      count: pendingCount,
      stuck_processing: stuckProcessingCount,
      summary: pendingCount > 0
        ? `${pendingCount} record(s) awaiting manual verification${stuckProcessingCount ? ` · ${stuckProcessingCount} still processing` : ''}.`
        : stuckProcessingCount > 0
          ? `${stuckProcessingCount} document(s) currently stuck in processing.`
          : 'No records currently waiting for verification.',
    },
    ocr_failures: {
      count: failedTotalCount,
      items: failedDocs,
      summary: failedTotalCount > 0
        ? `${failedDocs[0].original_filename}${failedTotalCount > 1 ? ` and ${failedTotalCount - 1} more` : ''}`
        : 'No failed OCR extractions.',
    },
    upcoming_embarkations: {
      count: upcomingTotalCount,
      items: upcomingRows,
      summary: upcomingTotalCount > 0
        ? `${upcomingRows[0].full_name} · ${upcomingRows[0].vessel_name} (${upcomingRows[0].embarkation_date})`
        : 'No pending crew embarkations recorded.',
    },
    last_updated: new Date().toISOString(),
  };
}

function getReportsSummary(db, query = {}) {
  const whereDoc = [];
  const argsDoc = [];
  if (query.date_from) { whereDoc.push('substr(d.created_at, 1, 10) >= ?'); argsDoc.push(String(query.date_from).trim()); }
  if (query.date_to) { whereDoc.push('substr(d.created_at, 1, 10) <= ?'); argsDoc.push(String(query.date_to).trim()); }
  const wSql = whereDoc.length ? `WHERE ${whereDoc.join(' AND ')}` : '';

  const daily = db
    .prepare(
      `SELECT substr(d.created_at, 1, 10) AS day,
              COUNT(*) AS total,
              SUM(CASE WHEN d.is_demo = 0 THEN 1 ELSE 0 END) AS live_count,
              SUM(CASE WHEN d.is_demo = 1 THEN 1 ELSE 0 END) AS demo_count,
              SUM(CASE WHEN d.processing_status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count
       FROM documents d ${wSql}
       GROUP BY day ORDER BY day DESC LIMIT 30`
    )
    .all(...argsDoc);

  const monthly = db
    .prepare(
      `SELECT substr(d.created_at, 1, 7) AS month,
              COUNT(*) AS total,
              SUM(CASE WHEN d.is_demo = 0 THEN 1 ELSE 0 END) AS live_count,
              SUM(CASE WHEN d.is_demo = 1 THEN 1 ELSE 0 END) AS demo_count,
              SUM(CASE WHEN d.processing_status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count
       FROM documents d ${wSql}
       GROUP BY month ORDER BY month DESC LIMIT 12`
    )
    .all(...argsDoc);

  const vesselWise = getVesselSummary(db).map((v) => ({
    vessel_name: v.name,
    cruise_line: v.cruise_line,
    total: v.total_records,
    pending_review: v.needs_review,
    verified: v.verified,
    approved: v.approved,
    live_count: Number(db.prepare('SELECT COUNT(*) AS cnt FROM crew_records WHERE vessel_id = ? AND is_demo = 0').get(v.id).cnt || 0),
    demo_count: Number(db.prepare('SELECT COUNT(*) AS cnt FROM crew_records WHERE vessel_id = ? AND is_demo = 1').get(v.id).cnt || 0),
  }));

  const failedDocuments = db
    .prepare(
      `SELECT id, original_filename, processing_error, is_demo, created_at
       FROM documents WHERE processing_status = 'FAILED' ORDER BY created_at DESC LIMIT 50`
    )
    .all();

  const pendingRecords = db
    .prepare(
      `SELECT r.id, r.full_name, r.vessel_name, r.nationality, r.embarkation_date, r.is_demo, d.original_filename
       FROM crew_records r JOIN documents d ON d.id = r.document_id
       WHERE r.review_status = 'NEEDS_REVIEW' ORDER BY r.embarkation_date ASC`
    )
    .all();

  const approvedRecords = db
    .prepare(
      `SELECT r.id, r.full_name, r.vessel_name, r.nationality, r.embarkation_date, r.approved_at, r.is_demo,
              u.full_name AS approved_by_name
       FROM crew_records r LEFT JOIN users u ON u.id = r.approved_by_user_id
       WHERE r.review_status = 'APPROVED' ORDER BY r.approved_at DESC`
    )
    .all();

  return {
    daily,
    monthly,
    vessel_wise: vesselWise,
    pending_records: pendingRecords,
    approved_records: approvedRecords,
    failed_documents: failedDocuments,
  };
}

function csvCell(val) {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function exportRecordsCsv(db, query = {}) {
  const res = listRecords(db, { ...query, page: '1', page_size: '1000' });
  const headers = [
    'Record ID', 'Crew Member', 'Position', 'Nationality', 'Date of Birth',
    'Passport Number', 'Passport Expiration', 'Cruise Line', 'Vessel',
    'Arrival Date', 'Embarkation Date', 'Hotel', 'Reason',
    'OCR Status', 'Review Status', 'Source Document', 'Data Type',
  ];
  const lines = [headers.map(csvCell).join(',')];
  for (const r of res.items) {
    lines.push([
      r.id, r.full_name, r.position, r.nationality, r.date_of_birth,
      r.passport_number, r.passport_expiration_date, r.cruise_line, r.vessel_name,
      r.arrival_date, r.embarkation_date, r.hotel_name, r.reason_for_stay,
      r.ocr_status, r.review_status, r.original_filename, r.is_demo ? 'DEMO POC' : 'LIVE',
    ].map(csvCell).join(','));
  }
  return `\ufeff${lines.join('\r\n')}`;
}

module.exports = {
  getDashboardSummary,
  getProcessingTrends,
  getActionCentre,
  getVesselSummary,
  getReportsSummary,
  exportRecordsCsv,
};
