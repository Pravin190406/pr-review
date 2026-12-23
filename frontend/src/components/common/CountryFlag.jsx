import React from 'react';

const NAME_TO_ISO = {
  ukraine: 'UA', ukrainian: 'UA', ua: 'UA',
  india: 'IN', indian: 'IN', in: 'IN',
  philippines: 'PH', filipino: 'PH', philippine: 'PH', ph: 'PH',
  brazil: 'BR', brazilian: 'BR', br: 'BR',
  romania: 'RO', romanian: 'RO', ro: 'RO',
  china: 'CN', chinese: 'CN', cn: 'CN',
  indonesia: 'ID', indonesian: 'ID', id: 'ID',
  'united kingdom': 'GB', uk: 'GB', british: 'GB', 'great britain': 'GB', gb: 'GB',
  'united states': 'US', usa: 'US', american: 'US', us: 'US',
  canada: 'CA', canadian: 'CA', ca: 'CA',
  norway: 'NO', norwegian: 'NO', no: 'NO',
  france: 'FR', french: 'FR', fr: 'FR',
  germany: 'DE', german: 'DE', de: 'DE',
  netherlands: 'NL', dutch: 'NL', nl: 'NL',
  spain: 'ES', spanish: 'ES', es: 'ES',
  italy: 'IT', italian: 'IT', it: 'IT',
  portugal: 'PT', portuguese: 'PT', pt: 'PT',
  poland: 'PL', polish: 'PL', pl: 'PL',
  mexico: 'MX', mexican: 'MX', mx: 'MX',
  colombia: 'CO', colombian: 'CO', co: 'CO',
  jamaica: 'JM', jamaican: 'JM', jm: 'JM',
  'south africa': 'ZA', za: 'ZA',
};

function FlagSvg({ iso }) {
  switch (iso) {
    case 'UA':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="8" fill="#005BBB" /><rect y="8" width="24" height="8" fill="#FFD500" /></svg>;
    case 'IN':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="5.33" fill="#FF9933" /><rect y="5.33" width="24" height="5.34" fill="#FFFFFF" /><rect y="10.67" width="24" height="5.33" fill="#138808" /><circle cx="12" cy="8" r="1.9" fill="none" stroke="#000080" strokeWidth="0.6" /></svg>;
    case 'PH':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="8" fill="#0038A8" /><rect y="8" width="24" height="8" fill="#CE1126" /><polygon points="0,0 10,8 0,16" fill="#FFFFFF" /><circle cx="3.3" cy="8" r="1.4" fill="#FCD116" /></svg>;
    case 'BR':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="16" fill="#009739" /><polygon points="12,2 22,8 12,14 2,8" fill="#FEDD00" /><circle cx="12" cy="8" r="3.1" fill="#012169" /></svg>;
    case 'RO':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="8" height="16" fill="#002B7F" /><rect x="8" width="8" height="16" fill="#FCD116" /><rect x="16" width="8" height="16" fill="#CE1126" /></svg>;
    case 'CN':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="16" fill="#DE2910" /><circle cx="5" cy="4.8" r="1.9" fill="#FFDE00" /><circle cx="8.6" cy="2.6" r="0.6" fill="#FFDE00" /><circle cx="9.6" cy="4.2" r="0.6" fill="#FFDE00" /><circle cx="9.6" cy="6.2" r="0.6" fill="#FFDE00" /><circle cx="8.6" cy="7.6" r="0.6" fill="#FFDE00" /></svg>;
    case 'ID':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="8" fill="#CE1126" /><rect y="8" width="24" height="8" fill="#FFFFFF" /></svg>;
    case 'GB':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="16" fill="#012169" /><path d="M0,0 L24,16 M24,0 L0,16" stroke="#FFFFFF" strokeWidth="3" /><path d="M0,0 L24,16 M24,0 L0,16" stroke="#C8102E" strokeWidth="1.4" /><path d="M12,0 V16 M0,8 H24" stroke="#FFFFFF" strokeWidth="4.5" /><path d="M12,0 V16 M0,8 H24" stroke="#C8102E" strokeWidth="2.6" /></svg>;
    case 'US':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="16" fill="#FFFFFF" /><rect width="24" height="2" y="0" fill="#B22234" /><rect width="24" height="2" y="4" fill="#B22234" /><rect width="24" height="2" y="8" fill="#B22234" /><rect width="24" height="2" y="12" fill="#B22234" /><rect width="11" height="8.5" fill="#3C3B6E" /></svg>;
    case 'CA':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="6" height="16" fill="#FF0000" /><rect x="6" width="12" height="16" fill="#FFFFFF" /><rect x="18" width="6" height="16" fill="#FF0000" /><circle cx="12" cy="8" r="2.2" fill="#FF0000" /></svg>;
    case 'NO':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="16" fill="#BA0C2F" /><path d="M8.5,0 V16 M0,8 H24" stroke="#FFFFFF" strokeWidth="4" /><path d="M8.5,0 V16 M0,8 H24" stroke="#00205B" strokeWidth="2" /></svg>;
    case 'FR':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="8" height="16" fill="#0055A4" /><rect x="8" width="8" height="16" fill="#FFFFFF" /><rect x="16" width="8" height="16" fill="#EF4135" /></svg>;
    case 'DE':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="5.33" fill="#000000" /><rect y="5.33" width="24" height="5.34" fill="#DD0000" /><rect y="10.67" width="24" height="5.33" fill="#FFCE00" /></svg>;
    case 'NL':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="5.33" fill="#AE1C28" /><rect y="5.33" width="24" height="5.34" fill="#FFFFFF" /><rect y="10.67" width="24" height="5.33" fill="#21468B" /></svg>;
    case 'ES':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="4" fill="#AA151B" /><rect y="4" width="24" height="8" fill="#F1BF00" /><rect y="12" width="24" height="4" fill="#AA151B" /></svg>;
    case 'IT':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="8" height="16" fill="#009246" /><rect x="8" width="8" height="16" fill="#FFFFFF" /><rect x="16" width="8" height="16" fill="#CE2B37" /></svg>;
    case 'PT':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="9" height="16" fill="#006600" /><rect x="9" width="15" height="16" fill="#FF0000" /><circle cx="9" cy="8" r="2.3" fill="#FFCC00" /></svg>;
    case 'PL':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="8" fill="#FFFFFF" /><rect y="8" width="24" height="8" fill="#DC143C" /></svg>;
    case 'MX':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="8" height="16" fill="#006847" /><rect x="8" width="8" height="16" fill="#FFFFFF" /><rect x="16" width="8" height="16" fill="#CE1126" /><circle cx="12" cy="8" r="1.4" fill="#8C6239" /></svg>;
    case 'CO':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="8" fill="#FCD116" /><rect y="8" width="24" height="4" fill="#003893" /><rect y="12" width="24" height="4" fill="#CE1126" /></svg>;
    case 'JM':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="16" fill="#009B3A" /><polygon points="0,0 12,8 0,16" fill="#000000" /><polygon points="24,0 12,8 24,16" fill="#000000" /><path d="M0,0 L24,16 M24,0 L0,16" stroke="#FED100" strokeWidth="2.4" /></svg>;
    case 'ZA':
      return <svg viewBox="0 0 24 16" className="flag-svg" aria-hidden="true"><rect width="24" height="8" fill="#E03C31" /><rect y="8" width="24" height="8" fill="#001489" /><path d="M0,0 L10,8 H24 M0,16 L10,8" stroke="#FFFFFF" strokeWidth="3.6" /><path d="M0,0 L10,8 H24 M0,16 L10,8" stroke="#007749" strokeWidth="2" /><polygon points="0,2 7,8 0,14" fill="#000000" /></svg>;
    default:
      return null;
  }
}

export function getCountryIso(raw) {
  const key = String(raw || '').trim().toLowerCase();
  if (!key) return null;
  return NAME_TO_ISO[key] || null;
}

export default function CountryFlag({ value }) {
  const label = String(value || '').trim();
  if (!label) return <span className="text-muted">Not Available</span>;
  const iso = getCountryIso(label);
  const display = label === label.toUpperCase() && label.length > 3
    ? label.charAt(0) + label.slice(1).toLowerCase()
    : label;
  return (
    <span className="country-cell">
      {iso ? <FlagSvg iso={iso} /> : null}
      <span>{display}</span>
    </span>
  );
}
