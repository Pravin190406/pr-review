import React from 'react';
import { statusBadgeClass, statusLabel } from '../../utils/format.js';

export default function StatusBadge({ code }) {
  return <span className={`badge ${statusBadgeClass(code)}`}>{statusLabel(code)}</span>;
}
